-- Последнее сообщение человека в топике. Сообщения бота сюда не пишутся.
-- Пустая таблица значит, что людей в топике ещё не слышали.

CREATE TABLE topic_speech (
  telegram_chat_id bigint NOT NULL,
  topic_id bigint NOT NULL,
  spoken_at timestamptz NOT NULL,
  PRIMARY KEY (telegram_chat_id, topic_id),
  CONSTRAINT topic_speech_topic_positive CHECK (topic_id > 0)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE topic_speech TO journal_app;
