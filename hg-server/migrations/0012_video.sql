-- The video source (plan 5.8): a show's recording, downloaded from YouTube or
-- uploaded, is turned into one frame a second so staff can list products
-- from it after the stream. Frames live in storage under videos/<show>/;
-- this row tracks the work and how many frames there are.
CREATE TABLE show_videos (
    show_id      uuid        PRIMARY KEY REFERENCES shows (id) ON DELETE CASCADE,
    source       text        NOT NULL CHECK (source IN ('youtube', 'upload')),
    status       text        NOT NULL CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
    stage        text        NOT NULL DEFAULT '' CHECK (stage IN ('', 'downloading', 'extracting')),
    progress_pct int         NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
    upload_key   text,       -- the uploaded recording, removed once its frames are made
    duration_sec int,
    frame_count  int         NOT NULL DEFAULT 0,
    error        text        NOT NULL DEFAULT '',
    attempt      int         NOT NULL DEFAULT 0, -- bumped by every start; stale workers stop
    created_by   uuid        REFERENCES staff (id),
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now() -- also the worker's heartbeat
);
CREATE INDEX show_videos_queue ON show_videos (status, updated_at);

ALTER TABLE captures DROP CONSTRAINT captures_source_check;
ALTER TABLE captures ADD CONSTRAINT captures_source_check CHECK (source IN ('upload', 'relay', 'video'));
