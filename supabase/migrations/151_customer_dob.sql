-- Customer card: date of birth (CIN already exists in column cin)
alter table customers add column if not exists dob date;
