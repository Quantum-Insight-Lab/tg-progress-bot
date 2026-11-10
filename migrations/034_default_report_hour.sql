-- Час рассылки по умолчанию — местная полночь. Прежние 18:00 переходят на 00:00.
UPDATE chats SET daily_cron = '00:00' WHERE btrim(daily_cron) = '18:00';
