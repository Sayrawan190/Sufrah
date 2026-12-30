from contextlib import contextmanager

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from . import config

pool: ConnectionPool | None = None


def open_pool():
    global pool
    if not config.DATABASE_URL:
        raise RuntimeError("DATABASE_URL ناقص. انسخ .env.example باسم .env وعبّه.")
    pool = ConnectionPool(config.DATABASE_URL, min_size=1, max_size=10, open=False,
                          kwargs={"row_factory": dict_row})
    pool.open(wait=True, timeout=10)


def close_pool():
    if pool:
        pool.close()


@contextmanager
def tx():
    """اتصال داخل معاملة وحدة: ينحفظ كله أو ما ينحفظ شيء."""
    with pool.connection() as conn:
        yield conn
