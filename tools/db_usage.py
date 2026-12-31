"""Where the database's space goes, and whose it is. READ ONLY.

    python3 tools/db_usage.py

Copy the database's External Database URL from Render first (Dashboard → the
Postgres → Connect → External); the script reads it from the clipboard, so
the password never appears on a command line or in a shell history. Or set
DATABASE_URL. The session is put in read-only mode before the first query:
nothing here can change a row.

Why each section exists:
  * Tables by size, with dead rows. Postgres never gives space back on its
    own: a row rewritten in place (a draft's autosave, an automatic turn-in's
    snapshot, `_auto_turn_in`) leaves the old copy behind until autovacuum
    marks it reusable, and the file never shrinks. Lots of dead rows or a
    table far bigger than its live data is bloat, not new work.
  * Space by email domain. Every row that has an owner, added up per domain,
    so anyone signed in from outside the school shows up.
  * Snapshots nobody owns. A share link (`snippets`) has no owner column:
    anyone can open /new, signed out, and press Share. Snapshots a
    submission points at belong to that student; the rest are shares, and
    the only place an outsider could use space without signing in.
"""
import os
import subprocess
import sys

SCHOOL = "mohawk.k12.pa.us"


def url():
    u = os.environ.get("DATABASE_URL", "").strip()
    if not u:
        try:
            u = subprocess.run(["pbpaste"], capture_output=True, text=True).stdout.strip()
        except OSError:
            u = ""
    if not u.startswith(("postgres://", "postgresql://")):
        sys.exit("Copy the External Database URL from Render first (it starts postgresql://).")
    return u


def mb(n):
    return "%.1f MB" % (float(n or 0) / 1e6)   # Postgres sums come back as Decimal


def main():
    import psycopg
    with psycopg.connect(url(), connect_timeout=20) as conn:
        conn.read_only = True
        cur = conn.cursor()

        def q(sql, *a):
            cur.execute(sql, a)
            return cur.fetchall()

        print("Database size:", q("select pg_size_pretty(pg_database_size(current_database()))")[0][0])

        print("\nTables, biggest first (total = rows + indexes + big values kept aside):")
        rows = q("""select c.relname, pg_total_relation_size(c.oid), s.n_live_tup, s.n_dead_tup,
                           s.last_autovacuum
                    from pg_class c join pg_stat_user_tables s on s.relid = c.oid
                    order by 2 desc limit 15""")
        for name, size, live, dead, vac in rows:
            print("  %-20s %10s  live rows %7s  dead rows %7s  last autovacuum %s"
                  % (name, mb(size), live, dead, vac.strftime("%Y-%m-%d") if vac else "never"))

        print("\nUsers by email domain:")
        for dom, n, last in q("""select lower(split_part(email, '@', 2)), count(*), max(last_seen)
                                 from users group by 1 order by 2 desc"""):
            print("  %-28s %5d users   last seen %s" % (dom, n, last.strftime("%Y-%m-%d")))

        # Bytes of what each user owns, table by table.
        owned = """
          select u.id, u.email, u.created_at, u.last_seen, sum(b) as bytes from users u join (
            select owner_id uid, octet_length(code) + octet_length(files) b from drafts
            union all select owner_id, size from images
            union all select user_id, size from student_photos
            union all select teacher_id, octet_length(code) + octet_length(files) from assignments
            union all select teacher_id, octet_length(body) from library_items
            union all select host_id, coalesce(octet_length(body),0) + coalesce(octet_length(notes),0) from live_sessions
            union all select sub.student_id, octet_length(s.code) + octet_length(s.files)
                      from submissions sub join snippets s on s.slug = sub.snippet_slug
            union all select student_id, octet_length(state) from lab_states
            union all select author_id, octet_length(body) from discussion_posts
          ) t on t.uid = u.id group by u.id"""
        print("\nSpace by email domain (what their rows hold):")
        for dom, n, b in q("select lower(split_part(email,'@',2)), count(*), sum(bytes) from (%s) x "
                           "group by 1 order by 3 desc" % owned):
            print("  %-28s %5d users  %10s" % (dom, n, mb(b)))

        outside = q("select email, created_at, last_seen, bytes from (%s) x where lower(email) not like %%s "
                    "order by bytes desc" % owned, "%@" + SCHOOL)
        print("\nEveryone outside @%s who owns anything (%d):" % (SCHOOL, len(outside)))
        for email, made, last, b in outside:
            print("  %-36s %10s  first %s  last %s" % (email, mb(b), made.strftime("%Y-%m-%d"),
                                                       last.strftime("%Y-%m-%d")))

        print("\nShare snapshots (no owner; a turned-in copy is a student's):")
        for kind, n, b in q("""select case when sub.id is null then 'share (anyone)' else 'turned in' end,
                                      count(*), sum(octet_length(s.code) + octet_length(s.files))
                               from snippets s left join submissions sub on sub.snippet_slug = s.slug
                               group by 1"""):
            print("  %-16s %7d  %10s" % (kind, n, mb(b)))
        print("  Shares by month made:")
        for m, n, b in q("""select to_char(s.created_at, 'YYYY-MM'), count(*),
                                   sum(octet_length(s.code) + octet_length(s.files))
                            from snippets s left join submissions sub on sub.snippet_slug = s.slug
                            where sub.id is null group by 1 order by 1"""):
            print("    %s %7d  %10s" % (m, n, mb(b)))
        big = q("""select s.slug, s.ide, s.created_at, octet_length(s.code) + octet_length(s.files) b
                   from snippets s left join submissions sub on sub.snippet_slug = s.slug
                   where sub.id is null order by b desc limit 10""")
        print("  The ten biggest shares:")
        for slug, ide, made, b in big:
            print("    /s/%-10s %-8s %s %10s" % (slug, ide, made.strftime("%Y-%m-%d"), mb(b)))

        # GameIDE's pictures and sounds. Copying a game for a student
        # (gameide classes.py, the starter copy) copies every asset row, and an
        # asset the game stops using is never deleted, so the same bytes can
        # sit here many times over.
        print("\nGameIDE assets (pictures and sounds in games):")
        for dom, n, b in q("""select lower(split_part(u.email,'@',2)), count(*), sum(a.size)
                              from gameide_assets a join gameide_projects p on p.id = a.project_id
                              join users u on u.id = p.owner_id group by 1 order by 3 desc"""):
            print("  %-28s %7d assets  %10s" % (dom, n, mb(b)))
        total, uniq = q("""select sum(size), (select sum(size) from (select distinct on (md5(data)) size
                                                from gameide_assets) d) from gameide_assets""")[0]
        print("  All of them %s; as distinct files only %s (the rest are exact copies)." % (mb(total), mb(uniq)))
        gone = q("""select count(*), sum(a.size) from gameide_assets a join gameide_projects p on p.id = a.project_id
                    where p.deleted_at is not null""")[0]
        print("  In games deleted from My Games: %d assets, %s" % (gone[0], mb(gone[1])))
        unused = q("""select count(*), sum(a.size) from gameide_assets a join gameide_projects p on p.id = a.project_id
                      where position(a.asset_id in p.data) = 0""")[0]
        print("  Not named anywhere in their game any more: %d assets, %s" % (unused[0], mb(unused[1])))
        print("  The ten games holding the most:")
        for slug, name, email, n, b in q("""select p.slug, p.name, u.email, count(*), sum(a.size)
                                            from gameide_assets a join gameide_projects p on p.id = a.project_id
                                            join users u on u.id = p.owner_id
                                            group by p.id, u.email order by 5 desc limit 10"""):
            print("    %-10s %-26s %-30s %6d  %10s" % (slug, (name or "")[:26], email, n, mb(b)))
        ptotal, puniq = q("""select sum(size), (select sum(size) from (select distinct on (md5(data)) size
                                                  from gameide_published_assets) d) from gameide_published_assets""")[0]
        print("  Published games' copies: %s; distinct files only %s." % (mb(ptotal), mb(puniq)))


if __name__ == "__main__":
    main()
