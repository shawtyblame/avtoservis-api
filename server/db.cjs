const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');

const pool = mysql.createPool({
  host: 'localhost',
  port: 3306,
  database: 'cu119777_juda',
  user: 'cu119777',
  password: '123',
  waitForConnections: true,
  connectionLimit: 10
});

const db = {
  prepare: (sql) => ({
    all: (...args) => pool.execute(sql, args).then(res => res[0]),
    get: (...args) => pool.execute(sql, args).then(res => res[0][0]),
    run: (...args) => pool.execute(sql, args).then(res => ({ lastInsertRowid: res[0].insertId }))
  }),
  exec: (sql) => pool.execute(sql)
};

const initDatabase = async () => {
  // --- Справочники ---
  const conn = await pool.getConnection();

  await conn.execute(`CREATE TABLE IF NOT EXISTS categories (
    id INT AUTO_INCREMENT PRIMARY KEY, name_ru TEXT NOT NULL, name_en TEXT,
    slug VARCHAR(255) UNIQUE NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS booking_statuses (
    id INT AUTO_INCREMENT PRIMARY KEY, name_ru TEXT NOT NULL, name_en TEXT,
    slug VARCHAR(255) UNIQUE NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS cars (
    id INT AUTO_INCREMENT PRIMARY KEY, make TEXT NOT NULL, model TEXT,
    year INT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  // --- Основные сущности ---
  // --- Roles ---
  await conn.execute(`CREATE TABLE IF NOT EXISTS roles (
    id INT AUTO_INCREMENT PRIMARY KEY, slug VARCHAR(255) UNIQUE NOT NULL,
    name_ru TEXT NOT NULL, name_en TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await conn.execute(`INSERT INTO roles (slug, name_ru, name_en) VALUES
    ('user', 'Пользователь', 'User'),
    ('admin', 'Администратор', 'Administrator')
    ON DUPLICATE KEY UPDATE slug=slug`);

  // --- Users (with role_id FK) ---
  await conn.execute(`CREATE TABLE IF NOT EXISTS users (
    id INT AUTO_INCREMENT PRIMARY KEY, email VARCHAR(255) UNIQUE NOT NULL, password TEXT NOT NULL,
    name TEXT, phone TEXT, avatar TEXT, role TEXT DEFAULT 'user',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  // Add role_id column if missing, migrate data
  const colCheck = await conn.execute(
    `SELECT COLUMN_NAME FROM information_schema.columns
     WHERE table_name = 'users' AND column_name = 'role_id' AND table_schema = DATABASE()`
  );
  if (colCheck[0].length === 0) {
    await conn.execute(`ALTER TABLE users ADD COLUMN role_id INT DEFAULT 1`);
    await conn.execute(`UPDATE users u JOIN roles r ON r.slug = u.role SET u.role_id = r.id`);
  }

  await conn.execute(`CREATE TABLE IF NOT EXISTS services (
    id INT AUTO_INCREMENT PRIMARY KEY, category_id INT, name_ru TEXT NOT NULL, name_en TEXT,
    description_ru TEXT, description_en TEXT,
    price DECIMAL(10,2), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    image TEXT,
    FOREIGN KEY (category_id) REFERENCES categories(id))`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS service_images (
    id INT AUTO_INCREMENT PRIMARY KEY, service_id INT NOT NULL,
    url TEXT NOT NULL, sort_order INT DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE)`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS parts (
    id INT AUTO_INCREMENT PRIMARY KEY, category_id INT,
    name_ru TEXT NOT NULL, name_en TEXT, description_ru TEXT, description_en TEXT,
    price DECIMAL(10,2), stock INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, image TEXT,
    FOREIGN KEY (category_id) REFERENCES categories(id))`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS part_images (
    id INT AUTO_INCREMENT PRIMARY KEY, part_id INT NOT NULL,
    url TEXT NOT NULL, sort_order INT DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (part_id) REFERENCES parts(id) ON DELETE CASCADE)`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS bookings (
    id INT AUTO_INCREMENT PRIMARY KEY, user_id INT, car_id INT, status_id INT DEFAULT 1,
    name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT,
    date DATE, time TIME, message TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (car_id) REFERENCES cars(id),
    FOREIGN KEY (status_id) REFERENCES booking_statuses(id))`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS booking_services (
    id INT AUTO_INCREMENT PRIMARY KEY, booking_id INT NOT NULL, service_id INT,
    service_name TEXT NOT NULL, quantity INT DEFAULT 1, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
    FOREIGN KEY (service_id) REFERENCES services(id))`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS booking_parts (
    id INT AUTO_INCREMENT PRIMARY KEY, booking_id INT NOT NULL, part_id INT, part_name TEXT,
    quantity INT DEFAULT 1, price DECIMAL(10,2), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
    FOREIGN KEY (part_id) REFERENCES parts(id))`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS gallery (
    id INT AUTO_INCREMENT PRIMARY KEY, title_ru TEXT NOT NULL, title_en TEXT,
    description_ru TEXT, description_en TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS gallery_images (
    id INT AUTO_INCREMENT PRIMARY KEY, gallery_id INT NOT NULL,
    url TEXT NOT NULL, sort_order INT DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (gallery_id) REFERENCES gallery(id) ON DELETE CASCADE)`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS gallery_comments (
    id INT AUTO_INCREMENT PRIMARY KEY, gallery_id INT NOT NULL, image_fk_id INT,
    image_id TEXT, comment_ru TEXT, comment_en TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (gallery_id) REFERENCES gallery(id) ON DELETE CASCADE,
    FOREIGN KEY (image_fk_id) REFERENCES gallery_images(id) ON DELETE CASCADE)`);

  await conn.execute(`CREATE TABLE IF NOT EXISTS contacts (
    id INT AUTO_INCREMENT PRIMARY KEY, type TEXT NOT NULL, value TEXT NOT NULL,
    label TEXT, order_num INT DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  // --- Default data ---
  const catCount = await conn.execute('SELECT id FROM categories LIMIT 1');
  if (catCount[0].length === 0) {
    await conn.execute(`INSERT INTO categories (name_ru, name_en, slug) VALUES
      ('Двигатель', 'Engine', 'engine'),
      ('Подвеска', 'Suspension', 'suspension'),
      ('Тормозная система', 'Brake system', 'brakes'),
      ('Выхлопная система', 'Exhaust system', 'exhaust'),
      ('Кузов', 'Body', 'body'),
      ('Салон', 'Interior', 'interior'),
      ('Электроника', 'Electronics', 'electronics'),
      ('Колёса и шины', 'Wheels and tires', 'wheels'),
      ('Другое', 'Other', 'other')`);
  }

  const statusCount = await conn.execute('SELECT id FROM booking_statuses LIMIT 1');
  if (statusCount[0].length === 0) {
    await conn.execute(`INSERT INTO booking_statuses (name_ru, name_en, slug) VALUES
      ('Новая', 'New', 'new'),
      ('Подтверждена', 'Confirmed', 'confirmed'),
      ('В работе', 'In progress', 'in_progress'),
      ('Выполнена', 'Completed', 'completed'),
      ('Отменена', 'Cancelled', 'cancelled')`);
  }

  const adminExists = await conn.execute(
    "SELECT u.id FROM users u JOIN roles r ON u.role_id = r.id WHERE r.slug = 'admin' LIMIT 1"
  );
  if (adminExists[0].length === 0) {
    const hashedPassword = bcrypt.hashSync('admin123', 10);
    await conn.execute(
      "INSERT INTO users (email, password, name, role_id) VALUES (?, ?, ?, (SELECT id FROM roles WHERE slug = 'admin'))",
      ['yelshankaclub@internet.ru', hashedPassword, 'Administrator']
    );
    console.log('Admin user created: yelshankaclub@internet.ru / admin123');
  }

  conn.release();
  console.log('MySQL 3NF database initialized');
};

initDatabase().catch(console.error);

module.exports = db;
