-- Счётчик сообщений человека в топике за календарный день. Темп канваса читает его.

ALTER TABLE topic_speech
  ADD COLUMN speech_count integer NOT NULL DEFAULT 0,
  ADD COLUMN speech_day date;
