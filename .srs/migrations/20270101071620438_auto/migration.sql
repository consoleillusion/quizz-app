DROP TRIGGER IF EXISTS `report_updated`;
--> statement-breakpoint
DROP VIEW IF EXISTS `report_view`;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `report` (
  `id` blob PRIMARY KEY DEFAULT (uuid7()) NOT NULL,
  `updated_at` integer DEFAULT (cast((julianday('now') - 2440587.5)*86400000 as integer)) NOT NULL,
  `owner` blob,
  `visibility` text DEFAULT 'private' NOT NULL,
  `reason` text NOT NULL,
  `comment` text,
  `resolved` integer DEFAULT 0,
  `question_id` blob NOT NULL,
  CONSTRAINT `report_question_id_fk` FOREIGN KEY (`question_id`) REFERENCES `question`(`id`) ON DELETE CASCADE,
  CONSTRAINT `report_owner_fk` FOREIGN KEY (`owner`) REFERENCES `user`(`id`) ON DELETE SET NULL,
  CONSTRAINT `report_visibility_check` CHECK(`visibility` IN ('private'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `report_question_id_index` ON `report` (`question_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `report_owner_index` ON `report` (`owner`);
--> statement-breakpoint
CREATE TRIGGER IF NOT EXISTS `report_updated`
AFTER UPDATE ON `report`
FOR EACH ROW
WHEN NEW.updated_at = OLD.updated_at
BEGIN
    UPDATE `report`
    SET updated_at = CAST(
      (julianday('now') - 2440587.5) * 86400000 AS INTEGER
    )
    WHERE id = OLD.id;
END;
--> statement-breakpoint
CREATE VIEW `report_view` AS
SELECT
  `t`.`id` AS `_key`,
  (CASE WHEN `t`.`id` IS NULL THEN NULL ELSE (lower(hex(substr(`t`.`id`, 1, 4))) || '-' || lower(hex(substr(`t`.`id`, 5, 2))) || '-' || lower(hex(substr(`t`.`id`, 7, 2))) || '-' || lower(hex(substr(`t`.`id`, 9, 2))) || '-' || lower(hex(substr(`t`.`id`, 11, 6)))) END) AS `id`,
  `t`.`updated_at` AS `updated_at`,
  (CASE WHEN `t`.`owner` IS NULL THEN NULL ELSE (lower(hex(substr(`t`.`owner`, 1, 4))) || '-' || lower(hex(substr(`t`.`owner`, 5, 2))) || '-' || lower(hex(substr(`t`.`owner`, 7, 2))) || '-' || lower(hex(substr(`t`.`owner`, 9, 2))) || '-' || lower(hex(substr(`t`.`owner`, 11, 6)))) END) AS `owner`,
  `t`.`visibility` AS `visibility`,
  `t`.`reason` AS `reason`,
  `t`.`comment` AS `comment`,
  `t`.`resolved` AS `resolved`,
  (CASE WHEN `t`.`question_id` IS NULL THEN NULL ELSE (lower(hex(substr(`t`.`question_id`, 1, 4))) || '-' || lower(hex(substr(`t`.`question_id`, 5, 2))) || '-' || lower(hex(substr(`t`.`question_id`, 7, 2))) || '-' || lower(hex(substr(`t`.`question_id`, 9, 2))) || '-' || lower(hex(substr(`t`.`question_id`, 11, 6)))) END) AS `question_id`,
  (SELECT json_object('id', (CASE WHEN `r`.`id` IS NULL THEN NULL ELSE (lower(hex(substr(`r`.`id`, 1, 4))) || '-' || lower(hex(substr(`r`.`id`, 5, 2))) || '-' || lower(hex(substr(`r`.`id`, 7, 2))) || '-' || lower(hex(substr(`r`.`id`, 9, 2))) || '-' || lower(hex(substr(`r`.`id`, 11, 6)))) END), 'updated_at', `r`.`updated_at`, 'owner', (CASE WHEN `r`.`owner` IS NULL THEN NULL ELSE (lower(hex(substr(`r`.`owner`, 1, 4))) || '-' || lower(hex(substr(`r`.`owner`, 5, 2))) || '-' || lower(hex(substr(`r`.`owner`, 7, 2))) || '-' || lower(hex(substr(`r`.`owner`, 9, 2))) || '-' || lower(hex(substr(`r`.`owner`, 11, 6)))) END), 'visibility', `r`.`visibility`, 'type', `r`.`type`, 'text', `r`.`text`, 'exhibit', `r`.`exhibit`, 'explanation', `r`.`explanation`, 'author', `r`.`author`, 'bloom', `r`.`bloom`, 'difficulty', `r`.`difficulty`, 'links', json(`r`.`links`), 'body', json(`r`.`body`)) FROM `question` AS `r` WHERE `r`.`id` = `t`.`question_id` LIMIT 1) AS `question`
FROM `report` AS `t`;
