-- Роль экрана счётчиков (B-20). Таблиц не добавляет.
-- Вход выключен: пароль ставит сервис grafana-role из окружения, в этот файл он не пишется.

CREATE ROLE grafana_read NOLOGIN;

GRANT SELECT ON ALL TABLES IN SCHEMA public TO grafana_read;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ALL TABLES IN SCHEMA public FROM grafana_read;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT ON TABLES TO grafana_read;
