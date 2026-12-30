CREATE TABLE IF NOT EXISTS users (
    id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    google_sub     text UNIQUE,                 -- رقم حساب جوجل، ثابت حتى لو تغيّر البريد
    email          text,
    legacy_chat_id bigint UNIQUE,               -- رقم المستخدم في بوت تليجرام
    name           text NOT NULL DEFAULT '',
    gender         text CHECK (gender IN ('male', 'female')),
    birth_year     int,
    height         double precision,
    weight         double precision,
    activity       text CHECK (activity IN ('low', 'light', 'moderate', 'high', 'very_high')),
    goal           text CHECK (goal IN ('cut', 'maintain', 'bulk')),
    day_start      int NOT NULL DEFAULT 4 CHECK (day_start BETWEEN 0 AND 23),
    t_cal          double precision NOT NULL DEFAULT 2000,
    t_p            double precision NOT NULL DEFAULT 120,
    t_f            double precision NOT NULL DEFAULT 60,
    t_c            double precision NOT NULL DEFAULT 240,
    ready          boolean NOT NULL DEFAULT false,
    month_notified date,
    created_at     timestamptz NOT NULL DEFAULT now()
);

-- للقواعد اللي انعملت قبل الدخول بجوجل
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub text UNIQUE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email text;

-- الذكاء مقفل لكل مستخدم لين ينفتح له من لوحة التحكم. ai_limit: كم مرة في اليوم
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_on boolean NOT NULL DEFAULT false;
ALTER TABLE users ADD COLUMN IF NOT EXISTS ai_limit int NOT NULL DEFAULT 5 CHECK (ai_limit BETWEEN 0 AND 1000);
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen timestamptz;

CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY,
    user_id    bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- هدف كل يوم ينحفظ معه، فتغيير الهدف ما يغيّر الأيام السابقة
CREATE TABLE IF NOT EXISTS days (
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    day     date NOT NULL,
    t_cal   double precision NOT NULL,
    t_p     double precision NOT NULL,
    t_f     double precision NOT NULL,
    t_c     double precision NOT NULL,
    PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS entries (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    bigint NOT NULL,
    day        date NOT NULL,
    name       text NOT NULL,
    note       text NOT NULL DEFAULT '',
    cal        double precision NOT NULL,
    p          double precision NOT NULL,
    f          double precision NOT NULL,
    c          double precision NOT NULL,
    grams      double precision NOT NULL DEFAULT 0,
    legacy_id  bigint UNIQUE,
    created_at timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (user_id, day) REFERENCES days ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS entries_user_day ON entries (user_id, day);

-- أصناف دائمة، القيم لكل 100 جم
CREATE TABLE IF NOT EXISTS items (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id   bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    name      text NOT NULL,
    cal       double precision NOT NULL,
    p         double precision NOT NULL,
    f         double precision NOT NULL,
    c         double precision NOT NULL,
    serving   double precision NOT NULL DEFAULT 100,
    legacy_id bigint UNIQUE
);
CREATE INDEX IF NOT EXISTS items_user ON items (user_id);

CREATE TABLE IF NOT EXISTS meals (
    id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id   bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    name      text NOT NULL,
    note      text NOT NULL DEFAULT '',
    cal       double precision NOT NULL,
    p         double precision NOT NULL,
    f         double precision NOT NULL,
    c         double precision NOT NULL,
    grams     double precision NOT NULL DEFAULT 0,
    legacy_id bigint UNIQUE
);
CREATE INDEX IF NOT EXISTS meals_user ON meals (user_id);

-- رقم من الجهاز لكل إضافة، عشان اللي تنرسل مرتين (انقطع النت قبل الرد) ما تتكرر
ALTER TABLE entries ADD COLUMN IF NOT EXISTS cid text;
ALTER TABLE items ADD COLUMN IF NOT EXISTS cid text;
ALTER TABLE meals ADD COLUMN IF NOT EXISTS cid text;
CREATE UNIQUE INDEX IF NOT EXISTS entries_cid ON entries (user_id, cid);
CREATE UNIQUE INDEX IF NOT EXISTS items_cid ON items (user_id, cid);
CREATE UNIQUE INDEX IF NOT EXISTS meals_cid ON meals (user_id, cid);

CREATE TABLE IF NOT EXISTS weights (
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    day     date NOT NULL,
    kg      double precision NOT NULL,
    PRIMARY KEY (user_id, day)
);

-- kind: b فطور، l غداء، d عشاء، s سناك، w وزن. weekday: 0 = الأحد
CREATE TABLE IF NOT EXISTS reminders (
    user_id   bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    kind      text NOT NULL CHECK (kind IN ('b', 'l', 'd', 's', 'w')),
    hour      int NOT NULL CHECK (hour BETWEEN 0 AND 23),
    minute    int NOT NULL DEFAULT 0 CHECK (minute BETWEEN 0 AND 59),
    weekday   int CHECK (weekday BETWEEN 0 AND 6),
    last_sent date,
    PRIMARY KEY (user_id, kind)
);

-- للقواعد اللي انعملت قبل إضافة الدقائق
ALTER TABLE reminders ADD COLUMN IF NOT EXISTS minute int NOT NULL DEFAULT 0 CHECK (minute BETWEEN 0 AND 59);

CREATE TABLE IF NOT EXISTS push_subs (
    endpoint text PRIMARY KEY,
    user_id  bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    p256dh   text NOT NULL,
    auth     text NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage (
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    day     date NOT NULL,
    kind    text NOT NULL,
    n       int NOT NULL,
    PRIMARY KEY (user_id, day, kind)
);

-- كل طلب للذكاء مع تكلفته. cost_ticks من رد xAI: كل 10,000,000,000 = دولار، وفاضي لو ما رجّعها
CREATE TABLE IF NOT EXISTS ai_calls (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id    bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    kind       text NOT NULL,
    model      text NOT NULL,
    tokens_in  int NOT NULL DEFAULT 0,
    tokens_out int NOT NULL DEFAULT 0,
    cost_ticks bigint,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ai_calls_user ON ai_calls (user_id, created_at);

CREATE TABLE IF NOT EXISTS reports (
    user_id bigint NOT NULL REFERENCES users ON DELETE CASCADE,
    month   date NOT NULL,
    body    text NOT NULL,
    PRIMARY KEY (user_id, month)
);

-- صفوف البوت اللي انتقلت، عشان إعادة النقل ما ترجّع شيء انحذف من الموقع
CREATE TABLE IF NOT EXISTS imported (
    kind text NOT NULL,
    id   bigint NOT NULL,
    PRIMARY KEY (kind, id)
);
