CREATE TABLE `homework_draft_photo` (
	`draft` text NOT NULL,
	`hash` text NOT NULL,
	`ref` text NOT NULL,
	`ct` blob NOT NULL,
	CONSTRAINT `homework_draft_photo_pk` PRIMARY KEY(`draft`, `hash`)
);
