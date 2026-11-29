import sqlite3, sys, json, base64

conn = sqlite3.connect(sys.argv[2])
conn.executescript(open(sys.argv[1]).read())
conn.execute("INSERT INTO sessions(id,title,provider,model,created_at,updated_at,last_activity_at) VALUES('s','Source','mock','m',1,1,1)")
svg = base64.b64encode(b'<svg xmlns="http://www.w3.org/2000/svg" width="300" height="160"><rect width="300" height="160" fill="#8b5cf6"/><text x="30" y="85" fill="white">Migrated image</text></svg>').decode()
items = {
 'markdown': {'content': '# Migrated document\n\n**Bold content**\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<script>window.archiveRan=true</script>'},
 'table': {'columns': ['name', {'key':'price','currency':'¥','divide':100,'decimals':2}], 'rows':[{'name':'Preserved row','price':1250}]},
 'chart': {'chart':{'type':'area','x_key':'month','data':[{'month':'Jan','value':10},{'month':'Feb','value':20}], 'series':[{'key':'value','label':'Revenue'}]}},
 'gallery': {'items':[{'data':svg,'mime':'image/svg+xml','caption':'Preserved image'}]},
 'timeline': {'items':[{'title':'Preserved event','date':'2026-09-29','status':'done','description':'Shipped'}]},
 'grid': {'items':[{'kind':'metric','title':'Total','value':42},{'kind':'chart','chart':{'type':'donut','data':[{'name':'A','value':10},{'name':'B','value':20}]}}]},
}
for i, (kind,item) in enumerate(items.items()):
    id='legacy-'+kind
    conn.execute('INSERT INTO canvas_saved_items(id,source_session_id,kind,title,item_json,revision,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',(id,'s',kind,'Migrated '+kind,json.dumps(item),2,1,2))
    conn.execute('INSERT INTO canvas_items(session_id,id,kind,title,item_json,source_saved_item_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',('s','mount-'+kind,kind,'Migrated '+kind,json.dumps(item),id,1,2))
conn.execute("INSERT INTO library_favorites(id,kind,saved_item_id,created_at) VALUES('fav','canvas','legacy-markdown',1)")
conn.execute("INSERT INTO library_recent_opens(id,kind,source_session_id,canvas_item_id,opened_at) VALUES('recent','canvas','s','mount-markdown',1)")
conn.execute('PRAGMA user_version=24')
conn.commit()
conn.close()
