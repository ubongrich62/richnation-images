-- Clock-in with office location: checked only at clock-in and clock-out (no tracking). Only the distance
-- from the office and "at office"/"away" are kept, never the staff member's coordinates.
ALTER TABLE attendance ADD COLUMN clock_in_distance_m INTEGER;
ALTER TABLE attendance ADD COLUMN clock_in_at_office INTEGER;
ALTER TABLE attendance ADD COLUMN clock_in_loc_error TEXT;
ALTER TABLE attendance ADD COLUMN clock_in_note TEXT;
ALTER TABLE attendance ADD COLUMN clock_out_distance_m INTEGER;
ALTER TABLE attendance ADD COLUMN clock_out_accuracy REAL;
ALTER TABLE attendance ADD COLUMN clock_out_at_office INTEGER;
ALTER TABLE attendance ADD COLUMN clock_out_loc_error TEXT;
ALTER TABLE attendance ADD COLUMN clock_out_note TEXT;
