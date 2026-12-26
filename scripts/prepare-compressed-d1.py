#!/usr/bin/env python3
"""Private, offline D1 replacement builder. Never opens the production DB for writes.
Run on an authorized full export; local SQLite inputs are only for rehearsals.
Artifacts contain withheld material: keep them outside version control.
"""
import argparse, base64, gzip, hashlib, json, math, os, pathlib, sqlite3
from collections import Counter
from datetime import datetime, timezone

os.umask(0o077)
ROOT = pathlib.Path(__file__).resolve().parents[1]
CHUNK = 24000
MAX_DB = 500_000_000
TARGET = 450_000_000
def require(ok, message):
    if not ok: raise RuntimeError(message)
def ident(name): return '"' + name.replace('"', '""') + '"'
def readonly(path): return sqlite3.connect(path.resolve().as_uri()+'?mode=ro', uri=True)
def ordinary_tables(db):
    return sorted(n for (n,) in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")
                  if not n.startswith(('sqlite_', '_cf_')))
def columns(db, table): return db.execute(f'PRAGMA table_info({ident(table)})').fetchall()
def integrity(db):
    require(db.execute('PRAGMA quick_check').fetchall()==[('ok',)], 'SQLite quick_check failed')
    require(not db.execute('PRAGMA foreign_key_check').fetchone(), 'Foreign key check failed')
def schema_sql(db, table):
    return db.execute("SELECT sql FROM sqlite_schema WHERE type='table' AND name=?", (table,)).fetchone()[0]
def encode_value(v):
    if isinstance(v, bytes): return {'blob_sha256':hashlib.sha256(v).hexdigest(),'bytes':len(v)}
    return v
def row_fingerprint(db, table, omit=()):
    selected=[c for c in columns(db,table) if c[1] not in omit]
    names=[c[1] for c in selected]
    keys=[c[1] for c in sorted(selected,key=lambda x:x[5]) if c[5]]
    # Stable primary-key order; non-key tables sort by all retained columns.
    sql=f'SELECT {",".join(map(ident,names))} FROM {ident(table)} ORDER BY {",".join(map(ident,keys or names))}'
    h=hashlib.sha256(); count=0
    for row in db.execute(sql):
        h.update(json.dumps([encode_value(v) for v in row],ensure_ascii=True,separators=(',',':')).encode()+b'\n')
        count+=1
    return {'rows':count,'sha256':h.hexdigest()}
def immutable_fingerprints(db):
    return {t:row_fingerprint(db,t,('chunk_count','storage_codec') if t=='judgment_body_documents' else ())
            for t in ordinary_tables(db) if t not in ('judgment_body_chunks','d1_migrations')}
def body_documents(db):
    has_codec=any(c[1]=='storage_codec' for c in columns(db,'judgment_body_documents'))
    return db.execute("SELECT sha256,kind,byte_count,chunk_count,"+("storage_codec" if has_codec else "'identity'")+" FROM judgment_body_documents ORDER BY sha256").fetchall()
def get_body(db, row):
    sha,kind,size,count,codec=row
    rows=db.execute('SELECT chunk_index,payload_base64 FROM judgment_body_chunks WHERE document_sha256=? ORDER BY chunk_index',(sha,)).fetchall()
    require(len(rows)==count and all(i==idx for idx,(i,_) in enumerate(rows)), 'Incomplete body '+sha)
    encoded=b''.join(base64.b64decode(s,validate=True) for _,s in rows)
    require(codec in ('identity','gzip'),'Unknown body encoding '+sha)
    raw=gzip.decompress(encoded) if codec=='gzip' else encoded
    require(len(raw)==size and hashlib.sha256(raw).hexdigest()==sha, 'Body SHA-256/size mismatch '+sha)
    return raw
def verify_bodies(db):
    stats=Counter()
    for row in body_documents(db):
        data=get_body(db,row);stats['documents']+=1;stats['decoded_bytes']+=len(data);stats[row[4]]+=1
    stats['stored_chunks']=db.execute('SELECT count(*) FROM judgment_body_chunks').fetchone()[0]
    stats['base64_payload_bytes']=db.execute('SELECT COALESCE(sum(length(payload_base64)),0) FROM judgment_body_chunks').fetchone()[0]
    return dict(stats)
def verify_pdfs(db):
    table=next((t for t in ('judgment_pdf_chunks','local_judgment_pdf_chunks') if t in ordinary_tables(db)),None)
    if not table: return {'records':0,'bytes':0,'digest':None}
    h=hashlib.sha256(); total=0; count=0
    for (id,) in db.execute(f'SELECT DISTINCT judgment_id FROM {ident(table)} ORDER BY judgment_id'):
        rows=db.execute(f'SELECT chunk_index,payload_base64 FROM {ident(table)} WHERE judgment_id=? ORDER BY chunk_index',(id,)).fetchall()
        raw=b''.join(base64.b64decode(s,validate=True) for _,s in rows)
        status=db.execute('SELECT content_status FROM judgments WHERE id=?',(id,)).fetchone()
        require(status is not None,'Orphan PDF')
        if status[0]=='published':
            require(all(i==idx for idx,(i,_) in enumerate(rows)) and raw.startswith(b'%PDF-'),'Incomplete published PDF')
        h.update(f'{id}:{hashlib.sha256(raw).hexdigest()}:{len(raw)}\n'.encode())
        total+=len(raw);count+=1
    return {'records':count,'bytes':total,'digest':h.hexdigest()}
def materialize(source,path):
    db=sqlite3.connect(path)
    if source.suffix.lower()=='.sql':
        # D1 export may list children before parents. Local reconstruction checks
        # all foreign keys after import; the replacement import is ordered below.
        db.execute('PRAGMA foreign_keys=OFF')
        db.executescript(source.read_text(encoding='utf-8'))
        db.commit()
    else:
        s=readonly(source);s.backup(db);s.close()
    integrity(db)
    return db
def migration(db, name):
    path=ROOT/'db/migrations'/name
    already=db.execute('SELECT 1 FROM d1_migrations WHERE name=?',(name,)).fetchone()
    if not already:
        db.executescript(path.read_text())
        db.execute('INSERT INTO d1_migrations(name) VALUES(?)',(name,))
        db.commit()
def sql_value(value):
    if value is None:return 'NULL'
    if isinstance(value,bytes):return "X'"+value.hex()+"'"
    if isinstance(value,str):
        if '\x00' in value:return "CAST(X'"+value.encode('utf-8').hex()+"' AS TEXT)"
        return "'"+value.replace("'","''")+"'"
    if isinstance(value,float):require(math.isfinite(value),'Nonfinite SQLite value')
    return repr(value)
def table_order(db, tables):
    done=[]; left=set(tables)
    while left:
        ready=sorted(t for t in left if all(f[2]==t or f[2] in done for f in db.execute(f'PRAGMA foreign_key_list({ident(t)})')))
        require(ready,'Cyclic or missing foreign-key tables; review import order')
        done.extend(ready);left.difference_update(ready)
    return done
def write_import(db, path):
    tables=table_order(db,ordinary_tables(db))
    with path.open('x',encoding='utf-8',newline='\n') as f:
        f.write('PRAGMA defer_foreign_keys=ON;\n')
        for t in tables:f.write(schema_sql(db,t).rstrip(';')+';\n')
        for t in tables:
            names=[c[1] for c in columns(db,t)]
            prefix=f'INSERT INTO {ident(t)} ({",".join(map(ident,names))}) VALUES('
            for row in db.execute(f'SELECT * FROM {ident(t)}'):
                line=prefix+','.join(map(sql_value,row))+');\n'
                require(len(line.encode())<=100000,'Oversized import statement in '+t)
                f.write(line)
        if db.execute("SELECT 1 FROM sqlite_schema WHERE name='sqlite_sequence'").fetchone():
            for name,seq in db.execute('SELECT name,seq FROM sqlite_sequence'):
                if name in tables:
                    f.write('DELETE FROM sqlite_sequence WHERE name='+sql_value(name)+';\n')
                    f.write('INSERT INTO sqlite_sequence(name,seq) VALUES('+sql_value(name)+','+sql_value(seq)+');\n')
        for sql,kind in db.execute("SELECT sql,type FROM sqlite_schema WHERE type IN ('index','view','trigger') AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY CASE type WHEN 'index' THEN 0 WHEN 'view' THEN 1 ELSE 2 END,name"):
            f.write(sql.rstrip(';')+';\n')
def prepare(source,out):
    out.mkdir(mode=0o700,parents=True,exist_ok=False)
    source=source.resolve(); require(source.is_file(),'Missing input')
    original=out/'source.sqlite'; db=materialize(source,original)
    require('d1_migrations' in ordinary_tables(db),'Source must include migration ledger')
    if source.suffix.lower()=='.sql':
        require('judgment_pdf_chunks' in ordinary_tables(db),'Production export must include the PDF table')
        require(db.execute("SELECT 1 FROM d1_migrations WHERE name='0009_judgment_pdfs.sql'").fetchone(),'Wrong production migration baseline')
    before=immutable_fingerprints(db); before_bodies=verify_bodies(db); before_pdfs=verify_pdfs(db)
    before_size=original.stat().st_size
    target=out/'compressed.sqlite'; replacement=sqlite3.connect(target);db.backup(replacement);db.close()
    migration(replacement,'0010_public_archive_indexes.sql')
    migration(replacement,'0011_body_storage_codec.sql')
    for row in body_documents(replacement):
        sha,_,size,_,_=row;raw=get_body(replacement,row);packed=gzip.compress(raw,compresslevel=6,mtime=0)
        codec='gzip' if len(packed)<len(raw) else 'identity'
        stored=packed if codec=='gzip' else raw
        chunks=[stored[i:i+CHUNK] for i in range(0,len(stored),CHUNK)]
        replacement.execute('DELETE FROM judgment_body_chunks WHERE document_sha256=?',(sha,))
        replacement.executemany('INSERT INTO judgment_body_chunks(document_sha256,chunk_index,payload_base64) VALUES(?,?,?)',[(sha,i,base64.b64encode(c).decode('ascii')) for i,c in enumerate(chunks)])
        replacement.execute('UPDATE judgment_body_documents SET chunk_count=?,storage_codec=? WHERE sha256=?',(len(chunks),codec,sha))
    replacement.commit();replacement.execute('VACUUM');integrity(replacement)
    after=immutable_fingerprints(replacement);after_bodies=verify_bodies(replacement);after_pdfs=verify_pdfs(replacement)
    require(before==after,'Metadata, source identity, PDF chunks or non-body table changed')
    require(before_bodies['documents']==after_bodies['documents'] and before_bodies['decoded_bytes']==after_bodies['decoded_bytes'],'Body inventory mismatch')
    require(before_pdfs==after_pdfs,'PDF bytes changed')
    size=target.stat().st_size
    require(size<MAX_DB,'Compressed database still exceeds free DB limit')
    sql=out/'compressed-import.sql';write_import(replacement,sql)
    migrations=[n for (n,) in replacement.execute('SELECT name FROM d1_migrations ORDER BY id')]
    manifest={'created_at':datetime.now(timezone.utc).isoformat(),'source_kind':'sql-export' if source.suffix.lower()=='.sql' else 'local-rehearsal','before_bytes':before_size,'after_bytes':size,'under_target':size<TARGET,'tables':after,'body_before':before_bodies,'body_after':after_bodies,'pdfs':after_pdfs,'migrations':migrations,'import_bytes':sql.stat().st_size}
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
    replacement.close()
    # Reconstruct the exact import file, not just the transformed SQLite copy.
    verify(sql,out/'manifest.json',out/'import-rehearsal.sqlite')
    print(json.dumps({k:v for k,v in manifest.items() if k!='tables'},indent=2))
def verify(source,manifest_path,path):
    require(not path.exists(),'Verification output already exists')
    manifest=json.loads(manifest_path.read_text())
    db=materialize(source,path)
    require(immutable_fingerprints(db)==manifest['tables'],'Replacement table fingerprint mismatch')
    require(verify_bodies(db)==manifest['body_after'],'Replacement body mismatch')
    require(verify_pdfs(db)==manifest['pdfs'],'Replacement PDF mismatch')
    require([n for (n,) in db.execute('SELECT name FROM d1_migrations ORDER BY id')]==manifest['migrations'],'Replacement migration ledger mismatch')
    for name in ('judgments_public_archive_date_idx','judgments_public_citation_date_idx'):
        require(db.execute("SELECT 1 FROM sqlite_schema WHERE type='index' AND name=?",(name,)).fetchone(),'Missing index '+name)
    db.close()
    print('Import verification passed: all decoded bodies, PDFs, metadata, migration ledger and indexes match.')
def main():
    p=argparse.ArgumentParser(description=__doc__);sub=p.add_subparsers(dest='action',required=True)
    prep=sub.add_parser('prepare');prep.add_argument('source',type=pathlib.Path);prep.add_argument('output_directory',type=pathlib.Path)
    ver=sub.add_parser('verify');ver.add_argument('export',type=pathlib.Path);ver.add_argument('manifest',type=pathlib.Path);ver.add_argument('verification_sqlite',type=pathlib.Path)
    a=p.parse_args()
    if a.action=='prepare':prepare(a.source,a.output_directory)
    else:verify(a.export,a.manifest,a.verification_sqlite)
if __name__=='__main__':main()
