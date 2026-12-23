-- Preserve the human-readable staff name on clock-in/out records.
ALTER TABLE teacher_attendance
  ADD COLUMN IF NOT EXISTS staff_name TEXT;
