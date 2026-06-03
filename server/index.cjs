const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const nodemailer = require('nodemailer');

const pool = mysql.createPool({
  host: process.env.DBHOST || 'localhost',
  port: parseInt(process.env.DBPORT || '3306'),
  database: process.env.DBNAME || 'cu119777_juda',
  user: process.env.DBUSER || 'cu119777',
  password: process.env.DBPASSWORD || '123',
  waitForConnections: true,
  connectionLimit: 10
});

const app = express();
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'autotuning-secret-key-2024';

const uploadsDir = path.join(__dirname, '../uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({ storage });

const transporter = nodemailer.createTransport({
  service: 'email',
  auth: {
    user: 'yelshankaclub@internet.ru',
    pass: 'KSqQeLxjOj7zZcNosx7B'
  }
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

app.use(express.static(path.join(__dirname, '../dist')));
app.use('/uploads', express.static(uploadsDir));

const authenticateToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
};

const requireAdmin = (req, res, next) => {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
};

// ==================== AUTH ====================

app.post('/api/auth/register', async (req, res) => {
  try {
    const { email, password, name } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const [existingRows] = await pool.execute('SELECT id FROM users WHERE email = ?', [email]);
    if (existingRows.length > 0) {
      return res.status(400).json({ error: 'User already exists' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const [result] = await pool.execute(
      'INSERT INTO users (email, password, name, role_id) VALUES (?, ?, ?, (SELECT id FROM roles WHERE slug = ?))',
      [email, hashedPassword, name || '', 'user']
    );

    const token = jwt.sign(
      { id: result.insertId, email, role: 'user' },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.status(201).json({
      token,
      user: { id: result.insertId, email, name, role: 'user', avatar: null }
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password required' });
    }

    const [rows] = await pool.execute(`
      SELECT u.*, r.slug as role FROM users u
      LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.email = ?`, [email]);
    if (rows.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const validPassword = await bcrypt.compare(password, rows[0].password);
    if (!validPassword) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    const token = jwt.sign(
      { id: rows[0].id, email: rows[0].email, role: rows[0].role },
      JWT_SECRET,
      { expiresIn: '7d' }
    );

    res.json({
      token,
      user: { id: rows[0].id, email: rows[0].email, name: rows[0].name, role: rows[0].role, avatar: rows[0].avatar }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', authenticateToken, async (req, res) => {
  const [rows] = await pool.execute(`
    SELECT u.id, u.email, u.name, u.avatar, r.slug as role
    FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?`, [req.user.id]);
  if (rows.length === 0) {
    return res.status(404).json({ error: 'User not found' });
  }
  res.json(rows[0]);
});

app.put('/api/auth/password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current and new password are required' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' });
    }

    const [rows] = await pool.execute('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }

    const validPassword = await bcrypt.compare(currentPassword, rows[0].password);
    if (!validPassword) {
      return res.status(401).json({ error: 'Current password is incorrect' });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await pool.execute('UPDATE users SET password = ? WHERE id = ?', [hashedPassword, req.user.id]);

    res.json({ message: 'Password updated successfully' });
  } catch (error) {
    console.error('Password change error:', error);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

app.put('/api/auth/profile', authenticateToken, async (req, res) => {
  try {
    const { name, avatar } = req.body;

    if (name !== undefined) {
      await pool.execute('UPDATE users SET name = ? WHERE id = ?', [name, req.user.id]);
    }
    if (avatar !== undefined) {
      await pool.execute('UPDATE users SET avatar = ? WHERE id = ?', [avatar, req.user.id]);
    }

    const [rows] = await pool.execute(`
      SELECT u.id, u.email, u.name, u.avatar, r.slug as role
      FROM users u LEFT JOIN roles r ON r.id = u.role_id WHERE u.id = ?`, [req.user.id]);
    res.json(rows[0]);
  } catch (error) {
    console.error('Profile update error:', error);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// ==================== CATEGORIES ====================

app.get('/api/categories', async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM categories ORDER BY id');
  res.json(rows);
});

// ==================== SERVICES ====================

async function attachServiceImages(services) {
  if (!services || services.length === 0) return services;
  const ids = services.map(s => s.id);
  const placeholders = ids.map(() => '?').join(',');
  const [images] = await pool.execute(
    `SELECT * FROM service_images WHERE service_id IN (${placeholders}) ORDER BY sort_order`,
    ids
  );
  const imgMap = {};
  for (const img of images) {
    if (!imgMap[img.service_id]) imgMap[img.service_id] = [];
    imgMap[img.service_id].push(img.url);
  }
  return services.map(s => ({
    ...s,
    images: imgMap[s.id] || [],
    image: imgMap[s.id]?.[0] || s.image
  }));
}

app.get('/api/services', async (req, res) => {
  const [rows] = await pool.execute(`
    SELECT s.*, c.name_ru as category_name, c.slug as category_slug, c.slug as category
    FROM services s
    LEFT JOIN categories c ON c.id = s.category_id
    ORDER BY s.created_at DESC
  `);
  res.json(await attachServiceImages(rows));
});

app.get('/api/services/:id', async (req, res) => {
  const [rows] = await pool.execute(`
    SELECT s.*, c.name_ru as category_name, c.slug as category_slug, c.slug as category
    FROM services s
    LEFT JOIN categories c ON c.id = s.category_id
    WHERE s.id = ?
  `, [req.params.id]);
  if (rows.length === 0) {
    return res.status(404).json({ error: 'Service not found' });
  }
  const result = await attachServiceImages(rows);
  res.json(result[0]);
});

app.post('/api/services', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name_ru, name_en, description_ru, description_en, category_id, price, images } = req.body;

    if (!name_ru) {
      return res.status(400).json({ error: 'Name (RU) is required' });
    }

    const [result] = await pool.execute(`
      INSERT INTO services (name_ru, name_en, description_ru, description_en, category_id, price)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [name_ru, name_en, description_ru, description_en, category_id || null, price || null]);

    const service = { id: result.insertId, name_ru, name_en, description_ru, description_en, category_id, price };

    if (images && Array.isArray(images)) {
      for (let i = 0; i < images.length; i++) {
        await pool.execute(
          'INSERT INTO service_images (service_id, url, sort_order) VALUES (?, ?, ?)',
          [service.id, images[i], i]
        );
      }
    }

    const attached = await attachServiceImages([service]);
    res.status(201).json(attached[0]);
  } catch (error) {
    console.error('Create service error:', error);
    res.status(500).json({ error: 'Failed to create service' });
  }
});

app.put('/api/services/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name_ru, name_en, description_ru, description_en, category_id, price, images } = req.body;

    await pool.execute(`
      UPDATE services
      SET name_ru = ?, name_en = ?, description_ru = ?, description_en = ?,
          category_id = ?, price = ?
      WHERE id = ?
    `, [name_ru, name_en, description_ru, description_en, category_id || null, price || null, req.params.id]);

    if (images && Array.isArray(images)) {
      await pool.execute('DELETE FROM service_images WHERE service_id = ?', [req.params.id]);
      for (let i = 0; i < images.length; i++) {
        await pool.execute(
          'INSERT INTO service_images (service_id, url, sort_order) VALUES (?, ?, ?)',
          [req.params.id, images[i], i]
        );
      }
    }

    const [rows] = await pool.execute('SELECT * FROM services WHERE id = ?', [req.params.id]);
    const attached = await attachServiceImages(rows);
    res.json(attached[0]);
  } catch (error) {
    console.error('Update service error:', error);
    res.status(500).json({ error: 'Failed to update service' });
  }
});

app.delete('/api/services/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await pool.execute('DELETE FROM services WHERE id = ?', [req.params.id]);
    res.json({ message: 'Service deleted' });
  } catch (error) {
    console.error('Delete service error:', error);
    res.status(500).json({ error: 'Failed to delete service' });
  }
});

// ==================== PARTS ====================

async function attachPartImages(parts) {
  if (!parts || parts.length === 0) return parts;
  const ids = parts.map(p => p.id);
  const placeholders = ids.map(() => '?').join(',');
  const [images] = await pool.execute(
    `SELECT * FROM part_images WHERE part_id IN (${placeholders}) ORDER BY sort_order`,
    ids
  );
  const imgMap = {};
  for (const img of images) {
    if (!imgMap[img.part_id]) imgMap[img.part_id] = [];
    imgMap[img.part_id].push(img.url);
  }
  return parts.map(p => ({
    ...p,
    images: imgMap[p.id] || [],
    image: imgMap[p.id]?.[0] || p.image
  }));
}

app.get('/api/parts', async (req, res) => {
  const [rows] = await pool.execute(`
    SELECT p.*, c.name_ru as category_name, c.slug as category_slug, c.slug as category
    FROM parts p
    LEFT JOIN categories c ON c.id = p.category_id
    ORDER BY p.created_at DESC
  `);
  res.json(await attachPartImages(rows));
});

app.get('/api/parts/:id', async (req, res) => {
  const [rows] = await pool.execute(`
    SELECT p.*, c.name_ru as category_name, c.slug as category_slug, c.slug as category
    FROM parts p
    LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.id = ?
  `, [req.params.id]);
  if (rows.length === 0) {
    return res.status(404).json({ error: 'Part not found' });
  }
  const result = await attachPartImages(rows);
  res.json(result[0]);
});

app.post('/api/parts', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name_ru, name_en, description_ru, description_en, category_id, price, image, stock, images } = req.body;

    if (!name_ru) {
      return res.status(400).json({ error: 'Name (RU) is required' });
    }

    const [result] = await pool.execute(`
      INSERT INTO parts (name_ru, name_en, description_ru, description_en, category_id, price, stock)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [name_ru, name_en, description_ru, description_en, category_id || null, price || null, stock || 0]);

    const part = { id: result.insertId, name_ru, name_en, description_ru, description_en, category_id, price, stock: stock || 0 };

    const imgs = images || (image ? [image] : []);
    for (let i = 0; i < imgs.length; i++) {
      await pool.execute(
        'INSERT INTO part_images (part_id, url, sort_order) VALUES (?, ?, ?)',
        [part.id, imgs[i], i]
      );
    }

    const attached = await attachPartImages([part]);
    res.status(201).json(attached[0]);
  } catch (error) {
    console.error('Create part error:', error);
    res.status(500).json({ error: 'Failed to create part' });
  }
});

app.put('/api/parts/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name_ru, name_en, description_ru, description_en, category_id, price, stock, images } = req.body;

    await pool.execute(`
      UPDATE parts
      SET name_ru = ?, name_en = ?, description_ru = ?, description_en = ?,
          category_id = ?, price = ?, stock = ?
      WHERE id = ?
    `, [name_ru, name_en, description_ru, description_en, category_id || null, price || null, stock || 0, req.params.id]);

    if (images && Array.isArray(images)) {
      await pool.execute('DELETE FROM part_images WHERE part_id = ?', [req.params.id]);
      for (let i = 0; i < images.length; i++) {
        await pool.execute(
          'INSERT INTO part_images (part_id, url, sort_order) VALUES (?, ?, ?)',
          [req.params.id, images[i], i]
        );
      }
    }

    const [rows] = await pool.execute('SELECT * FROM parts WHERE id = ?', [req.params.id]);
    const attached = await attachPartImages(rows);
    res.json(attached[0]);
  } catch (error) {
    console.error('Update part error:', error);
    res.status(500).json({ error: 'Failed to update part' });
  }
});

app.put('/api/parts/:id/stock', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { stock } = req.body;
    if (stock === undefined) {
      return res.status(400).json({ error: 'Stock amount required' });
    }
    await pool.execute('UPDATE parts SET stock = ? WHERE id = ?', [parseInt(stock), req.params.id]);
    const [rows] = await pool.execute('SELECT * FROM parts WHERE id = ?', [req.params.id]);
    res.json(rows[0]);
  } catch (error) {
    console.error('Update stock error:', error);
    res.status(500).json({ error: 'Failed to update stock' });
  }
});

app.delete('/api/parts/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await pool.execute('DELETE FROM parts WHERE id = ?', [req.params.id]);
    res.json({ message: 'Part deleted' });
  } catch (error) {
    console.error('Delete part error:', error);
    res.status(500).json({ error: 'Failed to delete part' });
  }
});

// ==================== BOOKINGS ====================

async function attachBookingDetails(bookings) {
  if (!bookings || bookings.length === 0) return bookings;
  const ids = bookings.map(b => b.id);
  const placeholders = ids.map(() => '?').join(',');

  const [services] = await pool.execute(
    `SELECT * FROM booking_services WHERE booking_id IN (${placeholders}) ORDER BY id`,
    ids
  );
  const [parts] = await pool.execute(
    `SELECT * FROM booking_parts WHERE booking_id IN (${placeholders}) ORDER BY id`,
    ids
  );

  const svcMap = {}; const partMap = {};
  for (const s of services) {
    if (!svcMap[s.booking_id]) svcMap[s.booking_id] = [];
    svcMap[s.booking_id].push(s);
  }
  for (const p of parts) {
    if (!partMap[p.booking_id]) partMap[p.booking_id] = [];
    partMap[p.booking_id].push(p);
  }

  return bookings.map(b => {
    const bServices = svcMap[b.id] || [];
    return {
      ...b,
      service: bServices[0]?.service_name || b.service || '',
      booking_services: bServices,
      booking_parts: partMap[b.id] || []
    };
  });
}

app.get('/api/bookings', authenticateToken, requireAdmin, async (req, res) => {
  const [rows] = await pool.execute(`
    SELECT b.*, u.email as user_email,
           bs.name_ru as status_name, bs.slug as status_slug, bs.slug as status,
           c.make as car_make, c.model as car_model,
           CASE WHEN c.make IS NOT NULL THEN CONCAT(c.make, COALESCE(CONCAT(' ', c.model), '')) ELSE NULL END as car
    FROM bookings b
    LEFT JOIN users u ON b.user_id = u.id
    LEFT JOIN booking_statuses bs ON bs.id = b.status_id
    LEFT JOIN cars c ON c.id = b.car_id
    ORDER BY b.created_at DESC
  `);
  res.json(await attachBookingDetails(rows));
});

app.get('/api/bookings/my', authenticateToken, async (req, res) => {
  const [rows] = await pool.execute(`
    SELECT b.*, bs.name_ru as status_name, bs.slug as status_slug, bs.slug as status
    FROM bookings b
    LEFT JOIN booking_statuses bs ON bs.id = b.status_id
    WHERE b.user_id = ? OR b.email = ?
    ORDER BY b.created_at DESC
  `, [req.user.id, req.user.email]);
  res.json(await attachBookingDetails(rows));
});

app.post('/api/bookings', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { name, phone, email, car, service, date, message, items } = req.body;

    if (!name || !phone || !service) {
      conn.release();
      return res.status(400).json({ error: 'Name, phone, and service are required' });
    }

    let userId = null;
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        userId = decoded.id;
      } catch (e) {}
    }

    await conn.beginTransaction();

    // Create or find car
    let carId = null;
    if (car) {
      const [existingCar] = await conn.execute(
        'SELECT id FROM cars WHERE make = ? AND model = ?',
        [car, '']
      );
      if (existingCar.length > 0) {
        carId = existingCar[0].id;
      } else {
        const [newCar] = await conn.execute(
          'INSERT INTO cars (make, model) VALUES (?, ?)',
          [car, '']
        );
        carId = newCar.insertId;
      }
    }

    const [result] = await conn.execute(`
      INSERT INTO bookings (user_id, car_id, name, phone, email, date, message)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, [userId, carId, name, phone, email, date || null, message || null]);

    const bookingId = result.insertId;

    // Link service
    const [matchedService] = await conn.execute(
      'SELECT id FROM services WHERE name_ru = ? LIMIT 1', [service]
    );
    await conn.execute(
      'INSERT INTO booking_services (booking_id, service_id, service_name) VALUES (?, ?, ?)',
      [bookingId, matchedService[0]?.id || null, service]
    );

    if (items && Array.isArray(items)) {
      for (const item of items) {
        if (item.id && item.quantity) {
          await conn.execute(
            'UPDATE parts SET stock = stock - ? WHERE id = ? AND stock >= ?',
            [item.quantity, item.id, item.quantity]
          );
          const [part] = await conn.execute('SELECT name_ru, price FROM parts WHERE id = ?', [item.id]);
          await conn.execute(
            'INSERT INTO booking_parts (booking_id, part_id, part_name, quantity, price) VALUES (?, ?, ?, ?, ?)',
            [bookingId, item.id, part[0]?.name_ru || '', item.quantity, part[0]?.price || 0]
          );
        }
      }
    }

    await conn.commit();
    conn.release();

    res.status(201).json({ id: bookingId, message: 'Booking created' });
  } catch (error) {
    await conn.rollback();
    conn.release();
    console.error('Booking error:', error);
    res.status(500).json({ error: 'Failed to create booking' });
  }
});

app.put('/api/bookings/:id/status', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { status } = req.body;
    const [statusRows] = await pool.execute('SELECT id FROM booking_statuses WHERE slug = ?', [status]);
    const statusId = statusRows[0]?.id || 1;
    await pool.execute('UPDATE bookings SET status_id = ? WHERE id = ?', [statusId, req.params.id]);
    res.json({ message: 'Status updated' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update status' });
  }
});

app.put('/api/bookings/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { name, phone, email, car, date, time, message, status } = req.body;
    const [statusRows] = await pool.execute('SELECT id FROM booking_statuses WHERE slug = ?', [status || 'new']);
    const statusId = statusRows[0]?.id || 1;

    await pool.execute(`
      UPDATE bookings
      SET name = ?, phone = ?, email = ?, date = ?, time = ?, message = ?, status_id = ?
      WHERE id = ?
    `, [name, phone, email, date, time, message, statusId, req.params.id]);

    const [rows] = await pool.execute('SELECT * FROM bookings WHERE id = ?', [req.params.id]);
    res.json(rows[0]);
  } catch (error) {
    console.error('Update booking error:', error);
    res.status(500).json({ error: 'Failed to update booking' });
  }
});

app.delete('/api/bookings/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await pool.execute('DELETE FROM bookings WHERE id = ?', [req.params.id]);
    res.json({ message: 'Booking deleted' });
  } catch (error) {
    console.error('Delete booking error:', error);
    res.status(500).json({ error: 'Failed to delete booking' });
  }
});

// ==================== GALLERY ====================

async function attachGalleryImages(items) {
  if (!items || items.length === 0) return items;
  const ids = items.map(i => i.id);
  const placeholders = ids.map(() => '?').join(',');
  const [images] = await pool.execute(
    `SELECT * FROM gallery_images WHERE gallery_id IN (${placeholders}) ORDER BY sort_order`,
    ids
  );
  const imgMap = {};
  const imgFullMap = {};
  for (const img of images) {
    if (!imgMap[img.gallery_id]) imgMap[img.gallery_id] = [];
    if (!imgFullMap[img.gallery_id]) imgFullMap[img.gallery_id] = [];
    imgMap[img.gallery_id].push(img.url);
    imgFullMap[img.gallery_id].push({ id: img.id, url: img.url, sort_order: img.sort_order });
  }
  return items.map(item => ({
    ...item,
    images: imgMap[item.id] || [],
    gallery_images: imgFullMap[item.id] || [],
    image: JSON.stringify(imgMap[item.id] || [])
  }));
}

app.get('/api/gallery', async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM gallery ORDER BY created_at DESC');
  res.json(await attachGalleryImages(rows));
});

app.get('/api/gallery/:id', async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM gallery WHERE id = ?', [req.params.id]);
  if (rows.length === 0) {
    return res.status(404).json({ error: 'Gallery item not found' });
  }
  const result = await attachGalleryImages(rows);
  res.json(result[0]);
});

app.post('/api/gallery', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { title_ru, title_en, description_ru, description_en, images } = req.body;

    if (!title_ru) {
      return res.status(400).json({ error: 'Title is required' });
    }

    const [result] = await pool.execute(`
      INSERT INTO gallery (title_ru, title_en, description_ru, description_en)
      VALUES (?, ?, ?, ?)
    `, [title_ru, title_en, description_ru, description_en]);

    const item = { id: result.insertId, title_ru, title_en, description_ru, description_en };

    if (images && Array.isArray(images)) {
      for (let i = 0; i < images.length; i++) {
        await pool.execute(
          'INSERT INTO gallery_images (gallery_id, url, sort_order) VALUES (?, ?, ?)',
          [item.id, images[i], i]
        );
      }
    }

    const attached = await attachGalleryImages([item]);
    res.status(201).json(attached[0]);
  } catch (error) {
    console.error('Create gallery error:', error);
    res.status(500).json({ error: 'Failed to create gallery item: ' + error.message });
  }
});

app.put('/api/gallery/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { title_ru, title_en, description_ru, description_en, images } = req.body;

    await pool.execute(`
      UPDATE gallery
      SET title_ru = ?, title_en = ?, description_ru = ?, description_en = ?
      WHERE id = ?
    `, [title_ru, title_en, description_ru, description_en, req.params.id]);

    if (images && Array.isArray(images)) {
      await pool.execute('DELETE FROM gallery_images WHERE gallery_id = ?', [req.params.id]);
      for (let i = 0; i < images.length; i++) {
        await pool.execute(
          'INSERT INTO gallery_images (gallery_id, url, sort_order) VALUES (?, ?, ?)',
          [req.params.id, images[i], i]
        );
      }
    }

    const [rows] = await pool.execute('SELECT * FROM gallery WHERE id = ?', [req.params.id]);
    const attached = await attachGalleryImages(rows);
    res.json(attached[0]);
  } catch (error) {
    console.error('Update gallery error:', error);
    res.status(500).json({ error: 'Failed to update gallery item' });
  }
});

app.delete('/api/gallery/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await pool.execute('DELETE FROM gallery WHERE id = ?', [req.params.id]);
    res.json({ message: 'Gallery item deleted' });
  } catch (error) {
    console.error('Delete gallery error:', error);
    res.status(500).json({ error: 'Failed to delete gallery item' });
  }
});

app.get('/api/gallery/:id/comments', async (req, res) => {
  try {
    const [rows] = await pool.execute(`
      SELECT gc.*, gi.url as image_url
      FROM gallery_comments gc
      LEFT JOIN gallery_images gi ON gi.id = gc.image_fk_id
      WHERE gc.gallery_id = ?
      ORDER BY gc.image_fk_id, gc.id
    `, [req.params.id]);
    res.json(rows);
  } catch (error) {
    res.status(500).json({ error: 'Failed to fetch comments' });
  }
});

app.post('/api/gallery/:id/comments', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { image_fk_id, comment_ru, comment_en } = req.body;
    if (!image_fk_id || !comment_ru) {
      return res.status(400).json({ error: 'Image ID and comment (RU) are required' });
    }

    const [existing] = await pool.execute(
      'SELECT id FROM gallery_comments WHERE gallery_id = ? AND image_fk_id = ?',
      [req.params.id, image_fk_id]
    );

    if (existing.length > 0) {
      await pool.execute(
        'UPDATE gallery_comments SET comment_ru = ?, comment_en = ? WHERE gallery_id = ? AND image_fk_id = ?',
        [comment_ru, comment_en || '', req.params.id, image_fk_id]
      );
    } else {
      await pool.execute(
        'INSERT INTO gallery_comments (gallery_id, image_fk_id, comment_ru, comment_en) VALUES (?, ?, ?, ?)',
        [req.params.id, image_fk_id, comment_ru, comment_en || '']
      );
    }

    const [rows] = await pool.execute(`
      SELECT gc.*, gi.url as image_url
      FROM gallery_comments gc
      LEFT JOIN gallery_images gi ON gi.id = gc.image_fk_id
      WHERE gc.gallery_id = ?
      ORDER BY gc.image_fk_id, gc.id
    `, [req.params.id]);
    res.json(rows);
  } catch (error) {
    console.error('Comment error:', error);
    res.status(500).json({ error: 'Failed to save comment' });
  }
});

app.delete('/api/gallery/:id/comments/:commentId', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await pool.execute('DELETE FROM gallery_comments WHERE id = ?', [req.params.commentId]);
    res.json({ message: 'Comment deleted' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete comment' });
  }
});

// ==================== UPLOAD ====================

app.post('/api/upload', authenticateToken, requireAdmin, upload.array('images', 10), (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'No files uploaded' });
    }
    const files = req.files.map(file => `/uploads/${file.filename}`);
    res.json({ files });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ error: 'Upload failed' });
  }
});

app.delete('/api/upload/:filename', authenticateToken, requireAdmin, (req, res) => {
  try {
    const filename = req.params.filename;
    const filepath = path.join(uploadsDir, filename);
    if (fs.existsSync(filepath)) {
      fs.unlinkSync(filepath);
      res.json({ message: 'File deleted' });
    } else {
      res.status(404).json({ error: 'File not found' });
    }
  } catch (error) {
    res.status(500).json({ error: 'Delete failed' });
  }
});

// ==================== CONTACTS ====================

app.get('/api/contacts', async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM contacts ORDER BY order_num');
  res.json(rows);
});

app.post('/api/feedback', async (req, res) => {
  try {
    const { name, phone, email, message } = req.body;

    if (!name || !message) {
      return res.status(400).json({ error: 'Name and message are required' });
    }

    const [emailContact] = await pool.execute("SELECT value FROM contacts WHERE type = 'email' LIMIT 1");
    const toEmail = emailContact[0]?.value || 'info@yelshankaclub.ru';

    await transporter.sendMail({
      from: 'yelshanka.club@gmail.com',
      to: toEmail,
      subject: `Новая заявка с сайта Автосервис от ${name}`,
      text: `Имя: ${name}\nТелефон: ${phone}\nEmail: ${email}\n\nСообщение:\n${message}`
    });

    res.json({ message: 'Сообщение отправлено!' });
  } catch (error) {
    console.error('Feedback error:', error);
    res.status(500).json({ error: 'Failed to send message' });
  }
});

app.post('/api/contacts', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { type, value, label, order_num } = req.body;
    if (!type || !value) {
      return res.status(400).json({ error: 'Type and value are required' });
    }
    const [result] = await pool.execute(
      'INSERT INTO contacts (type, value, label, order_num) VALUES (?, ?, ?, ?)',
      [type, value, label || '', order_num || 0]
    );
    const [rows] = await pool.execute('SELECT * FROM contacts WHERE id = ?', [result.insertId]);
    res.status(201).json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to create contact' });
  }
});

app.put('/api/contacts/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const { type, value, label, order_num } = req.body;
    await pool.execute(
      'UPDATE contacts SET type = ?, value = ?, label = ?, order_num = ? WHERE id = ?',
      [type, value, label || '', order_num || 0, req.params.id]
    );
    const [rows] = await pool.execute('SELECT * FROM contacts WHERE id = ?', [req.params.id]);
    res.json(rows[0]);
  } catch (error) {
    res.status(500).json({ error: 'Failed to update contact' });
  }
});

app.delete('/api/contacts/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    await pool.execute('DELETE FROM contacts WHERE id = ?', [req.params.id]);
    res.json({ message: 'Contact deleted' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to delete contact' });
  }
});

// ==================== SPA FALLBACK ====================

app.use((req, res) => {
  res.sendFile(path.join(__dirname, '../dist/index.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

module.exports = pool;
