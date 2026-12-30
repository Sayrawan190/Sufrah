"""يجهز قاعدة البيانات ومفاتيح الإشعارات. آمن تشغّله أكثر من مرة.

    python -m server.setup
"""
import psycopg
from psycopg import sql
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from . import config, push


def create_database(url: str):
    name = conninfo_to_dict(url)["dbname"]
    with psycopg.connect(make_conninfo(url, dbname="postgres"), autocommit=True) as conn:
        if not conn.execute("SELECT 1 FROM pg_database WHERE datname = %s", (name,)).fetchone():
            conn.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
            print(f"أنشأت قاعدة البيانات {name}")


SCHEMA = (config.ROOT / "server" / "schema.sql").read_text(encoding="utf-8")


def apply_schema(url: str):
    with psycopg.connect(url) as conn:
        conn.execute(SCHEMA)


if __name__ == "__main__":
    if not config.DATABASE_URL or "YOUR_PASSWORD" in config.DATABASE_URL:
        raise SystemExit("حط كلمة مرور PostgreSQL في ملف .env أول (DATABASE_URL).")
    create_database(config.DATABASE_URL)
    apply_schema(config.DATABASE_URL)
    push.public_key()
    print("قاعدة البيانات جاهزة.")
