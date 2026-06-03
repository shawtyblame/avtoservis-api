const { Pool } = require('pg');
const bcrypt = require('bcryptjs');

const pool = new Pool({
  host: 'localhost',
  port: 5432,
  database: 'YelshankaClub',
  user: 'postgres',
  password: '123'
});

const db = {
  prepare: (sql) => ({
    all: (...args) => pool.query(sql, args).then(res => res.rows),
    get: (...args) => pool.query(sql, args).then(res => res.rows[0]),
    run: (...args) => pool.query(sql, args).then(res => ({ lastInsertRowid: res.rows[0]?.id }))
  }),
  exec: (sql) => pool.query(sql)
};

const initDatabase = async () => {
  // --- Справочники ---
  await pool.query(`CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY, name_ru TEXT NOT NULL, name_en TEXT,
    slug TEXT UNIQUE NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS booking_statuses (
    id SERIAL PRIMARY KEY, name_ru TEXT NOT NULL, name_en TEXT,
    slug TEXT UNIQUE NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS cars (
    id SERIAL PRIMARY KEY, make TEXT NOT NULL, model TEXT,
    year INTEGER, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  // --- Основные сущности ---
  // --- Roles ---
  await pool.query(`CREATE TABLE IF NOT EXISTS roles (
    id SERIAL PRIMARY KEY, slug TEXT UNIQUE NOT NULL,
    name_ru TEXT NOT NULL, name_en TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`INSERT INTO roles (slug, name_ru, name_en) VALUES
    ('user', 'Пользователь', 'User'),
    ('admin', 'Администратор', 'Administrator')
    ON CONFLICT (slug) DO NOTHING`);

  // --- Users (with role_id FK) ---
  await pool.query(`CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL,
    name TEXT, phone TEXT, avatar TEXT, role TEXT DEFAULT 'user',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  // Add role_id column if missing, migrate data
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_name = 'users' AND column_name = 'role_id'
    ) THEN
      ALTER TABLE users ADD COLUMN role_id INTEGER REFERENCES roles(id) DEFAULT 1;
      UPDATE users SET role_id = r.id FROM roles r WHERE r.slug = users.role;
    END IF;
  END $$`);

  await pool.query(`CREATE TABLE IF NOT EXISTS services (
    id SERIAL PRIMARY KEY, category_id INTEGER REFERENCES categories(id),
    name_ru TEXT NOT NULL, name_en TEXT, description_ru TEXT, description_en TEXT,
    price NUMERIC(10,2), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    image TEXT)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS service_images (
    id SERIAL PRIMARY KEY, service_id INTEGER NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    url TEXT NOT NULL, sort_order INTEGER DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS parts (
    id SERIAL PRIMARY KEY, category_id INTEGER REFERENCES categories(id),
    name_ru TEXT NOT NULL, name_en TEXT, description_ru TEXT, description_en TEXT,
    price NUMERIC(10,2), stock INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, image TEXT)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS part_images (
    id SERIAL PRIMARY KEY, part_id INTEGER NOT NULL REFERENCES parts(id) ON DELETE CASCADE,
    url TEXT NOT NULL, sort_order INTEGER DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id),
    car_id INTEGER REFERENCES cars(id), status_id INTEGER REFERENCES booking_statuses(id) DEFAULT 1,
    name TEXT NOT NULL, phone TEXT NOT NULL, email TEXT,
    date DATE, time TIME, message TEXT, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS booking_services (
    id SERIAL PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    service_id INTEGER REFERENCES services(id), service_name TEXT NOT NULL,
    quantity INTEGER DEFAULT 1, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS booking_parts (
    id SERIAL PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    part_id INTEGER REFERENCES parts(id), part_name TEXT,
    quantity INTEGER DEFAULT 1, price NUMERIC(10,2),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS gallery (
    id SERIAL PRIMARY KEY, title_ru TEXT NOT NULL, title_en TEXT,
    description_ru TEXT, description_en TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS gallery_images (
    id SERIAL PRIMARY KEY, gallery_id INTEGER NOT NULL REFERENCES gallery(id) ON DELETE CASCADE,
    url TEXT NOT NULL, sort_order INTEGER DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS gallery_comments (
    id SERIAL PRIMARY KEY, gallery_id INTEGER NOT NULL REFERENCES gallery(id) ON DELETE CASCADE,
    image_fk_id INTEGER REFERENCES gallery_images(id) ON DELETE CASCADE,
    image_id TEXT, comment_ru TEXT, comment_en TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS contacts (
    id SERIAL PRIMARY KEY, type TEXT NOT NULL, value TEXT NOT NULL,
    label TEXT, order_num INTEGER DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);

  // --- Default data ---
  const catCount = await pool.query('SELECT id FROM categories LIMIT 1');
  if (catCount.rows.length === 0) {
    await pool.query(`INSERT INTO categories (name_ru, name_en, slug) VALUES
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

  const statusCount = await pool.query('SELECT id FROM booking_statuses LIMIT 1');
  if (statusCount.rows.length === 0) {
    await pool.query(`INSERT INTO booking_statuses (name_ru, name_en, slug) VALUES
      ('Новая', 'New', 'new'),
      ('Подтверждена', 'Confirmed', 'confirmed'),
      ('В работе', 'In progress', 'in_progress'),
      ('Выполнена', 'Completed', 'completed'),
      ('Отменена', 'Cancelled', 'cancelled')`);
  }

  const adminExists = await pool.query("SELECT id FROM users WHERE role_id = (SELECT id FROM roles WHERE slug = 'admin') LIMIT 1");
  if (adminExists.rows.length === 0) {
    const hashedPassword = bcrypt.hashSync('admin123', 10);
    await pool.query(
      "INSERT INTO users (email, password, name, role_id) VALUES ($1, $2, $3, (SELECT id FROM roles WHERE slug = 'admin'))",
      ['yelshankaclub@internet.ru', hashedPassword, 'Administrator']
    );
    console.log('Admin user created: yelshankaclub@internet.ru / admin123');
  }

  console.log('PostgreSQL 3NF database initialized');
};

initDatabase().catch(console.error);

module.exports = db;
