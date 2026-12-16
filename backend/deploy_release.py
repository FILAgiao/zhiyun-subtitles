"""Back up and deploy reviewed gateway code, the public site and download ZIP."""
import getpass,hashlib,json,shlex,stat,sys,time,urllib.request
from pathlib import Path
from datetime import datetime,timezone
sys.path.insert(0,str(Path('.testdeps/ssh').resolve()))
import paramiko
from public_page import account_page_for_request
from release_activation import RELEASE_LABEL,activate_gateway
root=Path(__file__).resolve().parent.parent
origin='https://47.77.182.216.sslip.io/gateway';remote='/opt/zhiyun-gateway/backend'
version=json.loads((root/'package.json').read_text(encoding='utf-8'))['version']
stamp=datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
files=['analytics_api.py','pricing.py','clips_api.py','clips.js','clips.css','speech_stream.py','study_api.py','storm_notes.py','attendance_api.py','operations_api.py','prompt_api.py','official-prompts.json','public_page.py','server.py','admin_api.py','admin.html','admin.css','admin.js','privacy.html','download.html','download.css','site.js','portal.css','portal.js','study.html','study.css','study.js','account.html','account.css','account.js','extension.zip']
files += ['ppt_ocr.py']
files += ['landing/'+name for name in ['brand-logo.png','plugin-qr.png','image-02.webp','image-01.webp','image-03.webp','image-04.webp','image-05.webp','image-06.webp']]
content={name:(root/'backend'/name).read_bytes() if name!='extension.zip' else (root/'dist'/('zhiyun-subtitles-'+version+'.zip')).read_bytes() for name in files}
client=paramiko.SSHClient();client.load_host_keys(str(root/'backend/.known_hosts'));client.set_missing_host_key_policy(paramiko.RejectPolicy())
password=getpass.getpass('SSH password (not echoed): ')
try:client.connect('47.77.182.216',username='root',password=password,look_for_keys=False,allow_agent=False,timeout=15,auth_timeout=15)
finally:password=None
sftp=client.open_sftp();backup=remote+'/.rollback-release-'+version+'-'+stamp

def command(cmd):
 _,out,err=client.exec_command(cmd,timeout=180);result=out.read().decode();error=err.read().decode();assert out.channel.recv_exit_status()==0,'Remote operation failed: '+error[:200];return result.strip()
def q(value):return shlex.quote(value)

def healthy_gateway():
 for _ in range(20):
  try:
   with urllib.request.urlopen(origin+'/health',timeout=5) as response:
    health=json.load(response)
    if response.status==200 and health['ok']:return health
  except Exception:pass
  time.sleep(1)
 raise RuntimeError('Public gateway health check failed.')

def deploy():
 sftp.mkdir(backup,0o700);sftp.mkdir(backup+'/landing',0o700)
 try:assert stat.S_ISDIR(sftp.stat(remote+'/landing').st_mode)
 except FileNotFoundError:sftp.mkdir(remote+'/landing',0o755)
 original_modes={}
 for name,data in content.items():
  dest=remote+'/'+name
  try:
   info=sftp.stat(dest);assert stat.S_ISREG(info.st_mode)
   original_modes[name]=stat.S_IMODE(info.st_mode)
   command('cp '+q(dest)+' '+q(backup+'/'+name));sftp.chmod(backup+'/'+name,0o600)
  except FileNotFoundError:pass
  candidate=dest+'.candidate-'+stamp
  with sftp.open(candidate,'wb') as f:f.set_pipelined(True);f.write(data)
  sftp.chmod(candidate,0o644)
  assert command('sha256sum '+q(candidate)).split()[0]==hashlib.sha256(data).hexdigest()
 print('Upload hashes verified. Staged files: '+', '.join(files),flush=True)
 config=json.loads(command("docker inspect zhiyun-gateway"))[0]
 assert config['Config']['WorkingDir']=='/app' and config['Config']['User']=='10001:10001'
 assert {m['Source']:m['Destination'] for m in config['Mounts'] if m['Type']=='bind'}=={'/opt/zhiyun-gateway/backend':'/app/backend','/opt/zhiyun-gateway/data':'/data'}
 assert set(config['NetworkSettings']['Networks'])=={'deploy_internal'}
 for name in ['analytics_api.py','pricing.py','clips_api.py','speech_stream.py','server.py','admin_api.py','prompt_api.py','study_api.py','attendance_api.py','operations_api.py','public_page.py','ppt_ocr.py','storm_notes.py']:
  code="compile(open('/app/backend/"+name+".candidate-"+stamp+"').read(), '"+name+"', 'exec')"
  command('docker exec zhiyun-gateway python -c '+q(code))
 snapshot='/data/gateway-before-'+version+'-'+stamp+'.sqlite3'
 code="import sqlite3,os; source=sqlite3.connect(os.environ['DATABASE_PATH']); target=sqlite3.connect('"+snapshot+"'); source.backup(target); target.close(); source.close(); os.chmod('"+snapshot+"',0o600)"
 command('docker exec zhiyun-gateway python -c '+q(code))
 env='/opt/zhiyun-gateway/gateway.env';command('cp '+q(env)+' '+q(backup+'/gateway.env'));sftp.chmod(backup+'/gateway.env',0o600)
 with sftp.open(env,'rb') as f:settings=f.read(sftp.stat(env).st_size).decode()
 settings='\n'.join(line for line in settings.splitlines() if not line.startswith(('ALLOW_EXTENSION_ORIGINS=','RELEASE_VERSION=')))+'\nALLOW_EXTENSION_ORIGINS=1\nRELEASE_VERSION='+version+'\n'
 env_candidate=env+'.candidate-'+stamp
 with sftp.open(env_candidate,'wb') as f:f.write(settings.encode())
 sftp.chmod(env_candidate,0o600);settings=None
 old='zhiyun-gateway-before-'+stamp
 h=config['HostConfig'];image=config['Config']['Image']
 args=['docker','run','-d','--name','zhiyun-gateway','--label',RELEASE_LABEL+'='+stamp,'--restart','unless-stopped','--stop-timeout','130','--network','deploy_internal','--user','10001:10001','--read-only','--tmpfs','/tmp:rw,noexec,nosuid,size=16m','--memory',str(h['Memory']),'--cpus',str((h['NanoCpus'] or 500000000)/1000000000),'--pids-limit',str(h['PidsLimit'] or 64),'--cap-drop','ALL','--security-opt','no-new-privileges:true','--env-file',env,'-v','/opt/zhiyun-gateway/backend:/app/backend:ro','-v','/opt/zhiyun-gateway/data:/data:rw','-w','/app',image,'python','backend/server.py','serve']
 published=[]

 def install_files():
  for name in files:
   published.append(name)
   sftp.posix_rename(remote+'/'+name+'.candidate-'+stamp,remote+'/'+name)
  published.append('gateway.env')
  sftp.posix_rename(env_candidate,env)

 def restore_files():
  for name in reversed(published):
   dest=env if name=='gateway.env' else remote+'/'+name
   mode=0o600 if name=='gateway.env' else original_modes.get(name)
   if mode is None:
    try:sftp.remove(dest)
    except FileNotFoundError:pass
   else:
    restored=dest+'.restore-'+stamp
    command('install -m '+format(mode,'o')+' '+q(backup+'/'+name)+' '+q(restored))
    sftp.posix_rename(restored,dest)

 def verify_candidate():
  health=healthy_gateway()
  for name in files:
   dest=remote+'/'+name
   assert command('sha256sum '+q(dest)).split()[0]==hashlib.sha256(content[name]).hexdigest()
  checks={}
  for name in ['clips.js','clips.css','admin.html','admin.js','admin.css','privacy.html','download.html','download.css','site.js','portal.css','portal.js','study.html','study.css','study.js','account.html','account.css','account.js','extension.zip']+[name for name in files if name.startswith('landing/')]:
   public='admin' if name=='admin.html' else 'privacy' if name=='privacy.html' else 'download' if name=='download.html' else name[:-5] if name in ('study.html','account.html') else name
   with urllib.request.urlopen(urllib.request.Request(origin+'/'+public,headers={'Cache-Control':'no-cache'}),timeout=30) as r:data=r.read()
   expected=content[name]
   if name=='account.html':
    capabilities=health['capabilities']
    expected=account_page_for_request(expected,'/'+public,{'registration':capabilities['email_registration'],'mail_configured':capabilities['mail_configured']})
   assert data==expected,'Public file differs: '+name
   checks[name]={'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
  return checks

 print('Backups ready: '+backup+' and '+snapshot,flush=True)
 checks=activate_gateway(command,previous_id=config['Id'],parked_name=old,release_tag=stamp,
                         install_files=install_files,start_candidate=lambda:command(' '.join(q(a) for a in args)),
                         verify_candidate=verify_candidate,restore_files=restore_files,verify_restored=healthy_gateway)
 command('docker rm '+q(old))
 report={'version':version,'backup':backup,'database_backup':snapshot,'changed':files,'public_files':checks,'health':'ok','url':origin+'/download'}
 (root/'backend'/('acceptance-'+version+'.json')).write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
 print('PASS: deployed '+version+', backup of code/env/SQLite created; all public files match; gateway healthy.',flush=True)

lock='/opt/zhiyun-gateway/.deploy-release-lock'
try:
 try:sftp.mkdir(lock,0o700)
 except OSError as error:raise RuntimeError('Cannot acquire the gateway release lock at '+lock) from error
 try:deploy()
 finally:sftp.rmdir(lock)
finally:sftp.close();client.close()
