CREATE TABLE IF NOT EXISTS employees (
  id          SERIAL PRIMARY KEY,
  emp_code    VARCHAR(50) UNIQUE NOT NULL,
  name        VARCHAR(150) NOT NULL,
  company     VARCHAR(150) NOT NULL DEFAULT 'RAINWIRE SOLUTION PRIVATE LIMITED',
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS attendance (
  employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date   DATE NOT NULL,
  status      VARCHAR(30) NOT NULL,
  in_time     TIME,
  PRIMARY KEY (employee_id, work_date)
);

CREATE TABLE IF NOT EXISTS meals (
  employee_id INT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  meal_date   DATE NOT NULL,
  breakfast   BOOLEAN NOT NULL DEFAULT FALSE,
  lunch       BOOLEAN NOT NULL DEFAULT FALSE,
  dinner      BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY (employee_id, meal_date)
);

CREATE TABLE IF NOT EXISTS settings (
  key   VARCHAR(50) PRIMARY KEY,
  value VARCHAR(255) NOT NULL
);

INSERT INTO settings (key, value) VALUES
  ('breakfast_rate', '50'),
  ('meal_rate', '61'),
  ('mess_name', 'JAGJIVAN RAM RPF ACADEMY, MANAK NAGAR, LUCKNOW')
ON CONFLICT (key) DO NOTHING;
