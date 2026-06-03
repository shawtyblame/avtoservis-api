const { Pool } = require('pg');

const pool = new Pool({
  host: 'localhost',
  port: 5432,
  database: 'YelshankaClub',
  user: 'postgres',
  password: '123'
});

async function migrateTo3NF() {
  console.log('=== Migration to 3NF started ===\n');

  // ========== 1. ROLES (отделяем role в справочник) ==========
  console.log('0. Creating roles table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS roles (
      id SERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL,
      name_ru TEXT NOT NULL, name_en TEXT,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`INSERT INTO roles (slug, name_ru, name_en) VALUES
    ('user', 'Пользователь', 'User'),
    ('admin', 'Администратор', 'Administrator')
    ON CONFLICT (slug) DO NOTHING`);

  // Add role_id column and migrate data
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'users' AND column_name = 'role_id'
    ) THEN
      ALTER TABLE users ADD COLUMN role_id INTEGER REFERENCES roles(id) DEFAULT 1;
      UPDATE users SET role_id = r.id FROM roles r WHERE r.slug = users.role;
    END IF;
  END $$`);
  console.log('  roles migrated');

  // ========== 2. CATEGORIES ==========
  console.log('1. Creating categories table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS categories (
      id SERIAL PRIMARY KEY,
      name_ru TEXT NOT NULL,
      name_en TEXT,
      slug TEXT UNIQUE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Extract distinct categories from services and parts
  await pool.query(`
    INSERT INTO categories (name_ru, slug)
    SELECT DISTINCT category, category FROM services WHERE category IS NOT NULL
    ON CONFLICT (slug) DO NOTHING
  `);
  await pool.query(`
    INSERT INTO categories (name_ru, slug)
    SELECT DISTINCT category, category FROM parts WHERE category IS NOT NULL
    ON CONFLICT (slug) DO NOTHING
  `);

  // ========== 2. CARS (нормализуем марку/модель авто) ==========
  console.log('2. Creating cars table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS cars (
      id SERIAL PRIMARY KEY,
      make TEXT NOT NULL,
      model TEXT,
      year INTEGER,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // ========== 3. BOOKING_STATUSES (статусы в справочник) ==========
  console.log('3. Creating booking_statuses table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS booking_statuses (
      id SERIAL PRIMARY KEY,
      name_ru TEXT NOT NULL,
      name_en TEXT,
      slug TEXT UNIQUE NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    INSERT INTO booking_statuses (name_ru, slug) VALUES
      ('Новая', 'new'),
      ('Подтверждена', 'confirmed'),
      ('В работе', 'in_progress'),
      ('Выполнена', 'completed'),
      ('Отменена', 'cancelled')
    ON CONFLICT (slug) DO NOTHING
  `);

  // ========== 4. SERVICE_IMAGES (1NF: выносим массив image) ==========
  console.log('4. Creating service_images table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS service_images (
      id SERIAL PRIMARY KEY,
      service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Migrate existing images from services (image field may contain JSON array or single URL)
  const services = await pool.query("SELECT id, image FROM services WHERE image IS NOT NULL AND image != ''");
  for (const s of services.rows) {
    let urls = [];
    try {
      const parsed = JSON.parse(s.image);
      urls = Array.isArray(parsed) ? parsed : [s.image];
    } catch {
      urls = [s.image];
    }
    for (let i = 0; i < urls.length; i++) {
      await pool.query(
        'INSERT INTO service_images (service_id, url, sort_order) VALUES ($1, $2, $3)',
        [s.id, urls[i], i]
      );
    }
  }
  console.log(`  Migrated ${services.rows.length} services with images`);

  // ========== 5. PART_IMAGES (1NF: выносим массив image) ==========
  console.log('5. Creating part_images table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS part_images (
      id SERIAL PRIMARY KEY,
      part_id INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const parts = await pool.query("SELECT id, image FROM parts WHERE image IS NOT NULL AND image != ''");
  for (const p of parts.rows) {
    let urls = [];
    try {
      const parsed = JSON.parse(p.image);
      urls = Array.isArray(parsed) ? parsed : [p.image];
    } catch {
      urls = [p.image];
    }
    for (let i = 0; i < urls.length; i++) {
      await pool.query(
        'INSERT INTO part_images (part_id, url, sort_order) VALUES ($1, $2, $3)',
        [p.id, urls[i], i]
      );
    }
  }
  console.log(`  Migrated ${parts.rows.length} parts with images`);

  // ========== 6. GALLERY_IMAGES (1NF: выносим image из gallery) ==========
  console.log('6. Creating gallery_images table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gallery_images (
      id SERIAL PRIMARY KEY,
      gallery_id INTEGER NOT NULL REFERENCES gallery(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      sort_order INTEGER DEFAULT 0,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const galleryItems = await pool.query("SELECT id, image FROM gallery WHERE image IS NOT NULL AND image != ''");
  for (const g of galleryItems.rows) {
    let urls = [];
    try {
      const parsed = JSON.parse(g.image);
      urls = Array.isArray(parsed) ? parsed : [g.image];
    } catch {
      urls = [g.image];
    }
    for (let i = 0; i < urls.length; i++) {
      await pool.query(
        'INSERT INTO gallery_images (gallery_id, url, sort_order) VALUES ($1, $2, $3)',
        [g.id, urls[i], i]
      );
    }
  }
  console.log(`  Migrated ${galleryItems.rows.length} gallery items with images`);

  // ========== 7. BOOKING_SERVICES (M:N связь заявок с услугами) ==========
  console.log('7. Creating booking_services table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS booking_services (
      id SERIAL PRIMARY KEY,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      service_id INTEGER REFERENCES services(id),
      service_name TEXT NOT NULL,
      quantity INTEGER DEFAULT 1,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // Migrate: map text service name to service_id where possible
  const bookings = await pool.query('SELECT id, service FROM bookings WHERE service IS NOT NULL');
  for (const b of bookings.rows) {
    const match = await pool.query('SELECT id FROM services WHERE name_ru = $1 LIMIT 1', [b.service]);
    const serviceId = match.rows.length > 0 ? match.rows[0].id : null;
    await pool.query(
      'INSERT INTO booking_services (booking_id, service_id, service_name) VALUES ($1, $2, $3)',
      [b.id, serviceId, b.service]
    );
  }
  console.log(`  Migrated ${bookings.rows.length} booking-service links`);

  // ========== 8. BOOKING_PARTS (M:N связь заявок с запчастями) ==========
  console.log('8. Creating booking_parts table...');
  await pool.query(`
    CREATE TABLE IF NOT EXISTS booking_parts (
      id SERIAL PRIMARY KEY,
      booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      part_id INTEGER REFERENCES parts(id),
      part_name TEXT,
      quantity INTEGER DEFAULT 1,
      price NUMERIC(10, 2),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  // ========== 9. ALTER services: add category_id FK ==========
  console.log('9. Adding category_id to services...');
  // Check if column exists
  const servicesCol = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'services' AND column_name = 'category_id'
  `);
  if (servicesCol.rows.length === 0) {
    await pool.query('ALTER TABLE services ADD COLUMN category_id INTEGER REFERENCES categories(id)');
    await pool.query(`
      UPDATE services SET category_id = c.id
      FROM categories c
      WHERE c.slug = services.category
    `);
    console.log('  category_id added and migrated');
  }

  // ========== 10. ALTER parts: add category_id FK ==========
  console.log('10. Adding category_id to parts...');
  const partsCol = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'parts' AND column_name = 'category_id'
  `);
  if (partsCol.rows.length === 0) {
    await pool.query('ALTER TABLE parts ADD COLUMN category_id INTEGER REFERENCES categories(id)');
    await pool.query(`
      UPDATE parts SET category_id = c.id
      FROM categories c
      WHERE c.slug = parts.category
    `);
    console.log('  category_id added and migrated');
  }

  // ========== 11. ALTER bookings: add car_id, status_id FK ==========
  console.log('11. Adding car_id and status_id to bookings...');
  const bookingsCol1 = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'bookings' AND column_name = 'car_id'
  `);
  if (bookingsCol1.rows.length === 0) {
    await pool.query('ALTER TABLE bookings ADD COLUMN car_id INTEGER REFERENCES cars(id)');
  }

  const bookingsCol2 = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'bookings' AND column_name = 'status_id'
  `);
  if (bookingsCol2.rows.length === 0) {
    await pool.query('ALTER TABLE bookings ADD COLUMN status_id INTEGER REFERENCES booking_statuses(id) DEFAULT 1');
    await pool.query(`
      UPDATE bookings SET status_id = bs.id
      FROM booking_statuses bs
      WHERE bs.slug = bookings.status
    `);
    console.log('  status_id added and migrated');
  }

  // ========== 12. Update gallery_comments FK to gallery_images ==========
  console.log('12. Adding image_fk_id to gallery_comments...');
  const gcCol = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'gallery_comments' AND column_name = 'image_fk_id'
  `);
  if (gcCol.rows.length === 0) {
    await pool.query('ALTER TABLE gallery_comments ADD COLUMN image_fk_id INTEGER REFERENCES gallery_images(id) ON DELETE CASCADE');
    // Try to match image_id strings to gallery_images by sort_order
    await pool.query(`
      UPDATE gallery_comments gc
      SET image_fk_id = gi.id
      FROM gallery_images gi
      WHERE gi.gallery_id = gc.gallery_id
        AND gi.sort_order = CAST(REPLACE(gc.image_id, 'img-', '') AS INTEGER) - 1
    `);
    console.log('  image_fk_id added');
  }

  console.log('\n=== Migration to 3NF completed ===');
}

migrateTo3NF().catch(e => { console.error(e); process.exit(1); }).finally(() => process.exit());
