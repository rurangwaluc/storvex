import {useEffect,useState,useRef} from 'react';
import './MarketplaceBuyerExport.css';
import {FileText,Mail} from 'lucide-react';
import {Laptop,Smartphone,Tablet,LogOut,RefreshCw} from 'lucide-react';
import './MarketplaceBuyerDevices.css';
import {ShieldCheck,Bell,Database,KeyRound,Monitor,Package,Tag,Download,Trash2,ChevronRight,Eye,EyeOff} from 'lucide-react';
import {marketplaceCustomerRequest,changeMarketplaceCustomerPassword} from '../../services/marketplaceCustomerAuth';
import './MarketplaceBuyerSettings.css';
import BuyerDrawer from './MarketplaceBuyerDrawer';
import {CheckCircle2,Circle,Lock} from 'lucide-react';
const base='/marketplace/customer';
function describeDevice(agent){
 const a=typeof agent==='string'?agent:'';
 const os=/CrOS/i.test(a)?'ChromeOS':/iPad/i.test(a)?'iPadOS':/iPhone|iPod/i.test(a)?'iOS':/Android/i.test(a)?'Android':/Windows/i.test(a)?'Windows':/Macintosh|Mac OS X/i.test(a)?'macOS':/Linux/i.test(a)?'Linux':'';
 const browser=/Edg(?:A|iOS)?\//i.test(a)?'Edge':/OPR\/|Opera/i.test(a)?'Opera':/SamsungBrowser\//i.test(a)?'Samsung Internet':/Firefox\/|FxiOS\//i.test(a)?'Firefox':/Chrome\/|CriOS\//i.test(a)?'Chrome':/Version\/.*Safari\//i.test(a)?'Safari':'';
 const device=os==='ChromeOS'?'Chromebook':os==='iOS'?'iPhone or iPod':os==='iPadOS'?'iPad':os==='Android'?(/Mobile/i.test(a)?'Android phone':'Android device'):os==='Windows'?'Windows device':os==='macOS'?'Mac':os==='Linux'?'Linux device':'Unknown device';
 return {title:browser?browser+' on '+device:device,os,kind:os==='iPadOS'?'tablet':os==='iOS'||(os==='Android'&&/Mobile/i.test(a))?'phone':os?'computer':'unknown'};
}
function sessionDate(value){const date=new Date(value);return value&&!Number.isNaN(date.getTime())?new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Kigali'}).format(date):'Date unavailable';}
function DeviceCard({session:s,busy,onRevoke}){const device=describeDevice(s.userAgent);const Icon=device.kind==='phone'?Smartphone:device.kind==='tablet'?Tablet:device.kind==='computer'?Laptop:Monitor;return <article className="ba-device-card"><div className="ba-device-main"><span className="ba-device-icon"><Icon size={22} aria-hidden="true"/></span><div className="ba-device-copy"><strong>{s.current?'This device':device.title}</strong>{s.current&&s.userAgent&&<p>{device.title}</p>}{device.os&&<p>{device.os}</p>}<p>Signed in {sessionDate(s.createdAt)}</p>{s.current&&<span className="ba-device-current"><CheckCircle2 size={14}/>Current session</span>}</div></div>{!s.current&&<button type="button" className="svx-bd-secondary ba-device-revoke" disabled={busy} onClick={()=>onRevoke(s.id)}><LogOut size={16}/>Sign out</button>}</article>}
function DeviceList({sessions,busy,onRevoke,onRetry}){const [target,setTarget]=useState(null),[page,setPage]=useState(1);const count=Array.isArray(sessions)?sessions.filter(s=>!s.current).length:0;const pages=Math.max(1,Math.ceil(count/5));const active=Math.min(page,pages);useEffect(()=>{setPage(p=>Math.min(p,pages))},[pages]);if(!Array.isArray(sessions))return busy?<div role="status" aria-label="Loading sessions" className="ba-device-list">{[0,1].map(i=><div className="ba-device-card ba-device-loading" key={i}><span/><div><i/><i/></div></div>)}</div>:<button type="button" className="svx-bd-secondary ba-device-revoke" onClick={onRetry}><RefreshCw size={16}/>Retry</button>;
 const current=sessions.filter(s=>s.current),others=sessions.filter(s=>!s.current);return <div className="ba-device-list">{current.length>0&&<section><h3>Current session</h3>{current.map(s=><DeviceCard key={s.id} session={s} busy={busy} onRevoke={setTarget}/>)}</section>}<section><h3>Other sessions ({others.length})</h3>{others.length?others.slice((active-1)*5,active*5).map(s=><DeviceCard key={s.id} session={s} busy={busy} onRevoke={setTarget}/>):<p className="ba-device-empty">No other active sessions.</p>}{others.length>0&&<div className="ba-device-pages"><span>Showing {(active-1)*5+1}–{Math.min(active*5,count)} of {count} sessions</span>{pages>1&&<nav aria-label="Session pages"><button type="button" className="svx-bd-secondary" disabled={busy||active===1} onClick={()=>{setPage(active-1);setTarget(null)}}>Previous</button><span aria-live="polite">{active} / {pages}</span><button type="button" className="svx-bd-secondary" disabled={busy||active===pages} onClick={()=>{setPage(active+1);setTarget(null)}}>Next</button></nav>}</div>}</section>{target&&others.some(s=>s.id===target)&&<div className="ba-device-confirm" role="group" aria-label="Confirm remote sign out"><strong>Sign out this session?</strong><p>Access from this session will be revoked.</p><div><button type="button" className="svx-bd-secondary" disabled={busy} onClick={()=>setTarget(null)}>Cancel</button><button type="button" className="svx-bd-secondary ba-device-revoke" disabled={busy} onClick={()=>{onRevoke(target);setTarget(null)}}>Confirm sign out</button></div></div>}<div className="svx-bd-note ba-device-note"><ShieldCheck size={20}/><div><strong>Don't recognize a session?</strong><p>Sign it out and secure your account.</p></div></div></div>}

function Card({icon:Icon,title,description,children}){return <section className="ba07-card"><header><Icon size={25} aria-hidden="true"/><div><h2>{title}</h2><p>{description}</p></div></header><div className="ba07-rows">{children}</div></section>}
function Row({icon:Icon,title,description,action,danger=false,children}){return <div className={'ba07-row'+(danger?' danger':'')}><Icon size={21} aria-hidden="true"/><div className="ba07-copy"><strong>{title}</strong><p>{description}</p></div>{action?<button className="ba07-link" type="button" aria-label={title} onClick={action}><ChevronRight size={19}/></button>:children}</div>}
function Toggle({label,value,disabled,onChange}){return <button type="button" role="switch" aria-label={label} aria-checked={value} disabled={disabled} className="ba07-toggle" onClick={()=>onChange(!value)}><span/></button>}
export default function MarketplaceBuyerSettings({customer}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false),[panel,setPanel]=useState(''),[sessions,setSessions]=useState(null),[password,setPassword]=useState({currentPassword:'',newPassword:'',confirm:''}),[visible,setVisible]=useState({}),[confirmed,setConfirmed]=useState(false);
 const [exportId,setExportId]=useState(''),[exportCode,setExportCode]=useState('');
 const [exportFile,setExportFile]=useState(null),[maskedEmail,setMaskedEmail]=useState(''),[resendAt,setResendAt]=useState(0),[remaining,setRemaining]=useState(0),[exportChoosing,setExportChoosing]=useState(true),[exportAction,setExportAction]=useState('');
 const exportFlight=useRef(false),otpInput=useRef(null);
 useEffect(()=>{if(panel!=='EXPORT'||!resendAt)return;const tick=()=>setRemaining(Math.max(0,Math.ceil((resendAt-Date.now())/1000)));tick();const timer=setInterval(tick,1000);return()=>clearInterval(timer)},[panel,resendAt]);
 useEffect(()=>{if(panel==='EXPORT'&&exportId&&!exportFile&&!exportChoosing)otpInput.current?.focus({preventScroll:true})},[panel,exportId,exportFile,exportChoosing]);
 const [reload,setReload]=useState(0),[loadFailed,setLoadFailed]=useState(false);
 const passwordless=process.env.NEXT_PUBLIC_MARKETPLACE_CUSTOMER_OTP_ENABLED==='true';
 useEffect(()=>{let live=true;setData(null);setLoadFailed(false);marketplaceCustomerRequest(base+'/settings').then(r=>{if(live)setData(r)}).catch(e=>{if(live){setLoadFailed(true);setError(e.message)}});return()=>{live=false}},[customer?.id,reload]);
 async function run(fn){if(busy)return;setBusy(true);setError('');setNotice('');try{await fn()}catch(e){setError(e.message||'Could not complete the request.')}finally{setBusy(false)}}
 function open(next){setExportId('');setExportCode('');setExportFile(null);setExportChoosing(true);setExportAction('');setMaskedEmail('');setResendAt(0);setRemaining(0);setVisible({});setPanel(next);setConfirmed(false);setNotice('');setError('');setPassword({currentPassword:'',newPassword:'',confirm:''});if(next==='sessions'){setSessions(null);run(async()=>setSessions((await marketplaceCustomerRequest(base+'/sessions')).sessions))}}
 function update(key,value){run(async()=>{const r=await marketplaceCustomerRequest(base+'/settings',{method:'PATCH',body:{[key]:value}});setData(d=>({...d,preferences:r.preferences}));setNotice('Preference saved.')})}
 function saveFile(file){const url=URL.createObjectURL(file.blob);const a=document.createElement('a');a.href=url;a.download=file.name;a.rel='noopener';document.body.appendChild(a);try{a.click()}finally{a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}}
 async function downloadExport(action,enteredCode=exportCode){
  if(busy||exportFlight.current||exportFile)return;
  if(action==='VERIFY'&&(!exportId||!/^\d{6}$/.test(enteredCode)))return;
  if(action==='START'&&Date.now()<resendAt)return;
  exportFlight.current=true;setExportAction(action);setBusy(true);setError('');setNotice('');
  try{
   const body=action==='VERIFY'?{kind:'EXPORT',action,id:exportId,code:enteredCode,format:'pdf'}:{kind:'EXPORT',action:'START',format:'pdf'};
   const r=await marketplaceCustomerRequest(base+'/privacy-requests',{method:'POST',body});
   if(action==='START'){
    if(!r?.challengeId)throw Error('Verification unavailable.');
    setExportId(r.challengeId);setExportChoosing(false);setExportCode('');setMaskedEmail(r.maskedEmail||'your registered email');
    const seconds=Number.isFinite(r.resendAfterSeconds)?Math.max(60,r.resendAfterSeconds):60;setRemaining(seconds);setResendAt(Date.now()+seconds*1000);return;
   }
   if(r?.request?.status!=='COMPLETED')throw Error('Export unavailable.');
   let file;
   {
    if(r.file?.format!=='pdf'||r.file?.encoding!=='base64'||typeof r.file.content!=='string')throw Error('PDF export unavailable. Request a new code and try again.');
    const raw=atob(r.file.content);if(!raw.startsWith('%PDF-'))throw Error('Invalid PDF response. Request a new code and try again.');
    const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));file={name:'storvex-personal-data.pdf',blob:new Blob([bytes],{type:'application/pdf'})};
   }
   setExportCode('');setExportFile(file);setData(d=>d?{...d,requests:[r.request,...(d.requests||[]).filter(x=>x.id!==r.request.id&&(x.kind!=='EXPORT'||x.status!=='PENDING'))]}:d);
   try{saveFile(file)}catch{setError('Automatic download could not start. Use Download again below.');}
  }catch(e){setError(e.message||'Could not complete your data export. Try again.');}
  finally{exportFlight.current=false;setExportAction('');setBusy(false);}
 }
 function enterExportCode(raw){const next=raw.replace(/[^0-9]/g,'').slice(0,6);setExportCode(next);setError('');if(next.length===6)void downloadExport('VERIFY',next);}
 function continueExport(){if(exportChoosing&&exportId){setExportChoosing(false);setError('');return;}void downloadExport(exportId?'VERIFY':'START');}

 function privacy(kind){run(async()=>{const r=await marketplaceCustomerRequest(base+'/privacy-requests',{method:'POST',body:{kind,confirm:true}});setData(d=>({...d,requests:[r.request,...(d?.requests||[]).filter(x=>x.id!==r.request.id)]}));setPanel('');setNotice('Request recorded. Reference: '+r.request.id)})}
 function revoke(id){run(async()=>{await marketplaceCustomerRequest(base+'/sessions/'+encodeURIComponent(id),{method:'DELETE'});setSessions(s=>s.filter(x=>x.id!==id));setNotice('Device signed out.');const refreshed=await marketplaceCustomerRequest(base+'/sessions');if(!Array.isArray(refreshed.sessions))throw new Error('Could not refresh sessions. Reopen this drawer.');setSessions(refreshed.sessions)})}
 function savePassword(e){e.preventDefault();if(!rules.every(([,ok])=>ok)||password.newPassword!==password.confirm){setError('The new passwords do not match.');return;}run(async()=>{await changeMarketplaceCustomerPassword({currentPassword:password.currentPassword,newPassword:password.newPassword});setPassword({currentPassword:'',newPassword:'',confirm:''});setPanel('');setNotice('Password changed.')})}
 const rules=[['At least 8 characters',password.newPassword.length>=8],['Include a lowercase letter',/[a-z]/.test(password.newPassword)],['Include an uppercase letter',/[A-Z]/.test(password.newPassword)],['Include a number',/[0-9]/.test(password.newPassword)],['Include a symbol',/[^A-Za-z0-9]/.test(password.newPassword)]];
 const score=rules.filter(([,ok])=>ok).length,match=!!password.confirm&&password.newPassword===password.confirm;
 const pending=kind=>data?.requests?.find(r=>r.kind===kind&&r.status==='PENDING');
 return <div className="ba07-settings">
 {!panel&&error&&<p role="alert" className="ba07-feedback danger">{error}</p>}{notice&&<p role="status" className="ba07-feedback">{notice}</p>}
 <Card icon={ShieldCheck} title="Login & security" description="Keep your account secure.">
 <Row icon={KeyRound} title={passwordless?'Sign-in method':'Password'} description={passwordless?'Sign in with your email verification code.':'Change your account password.'} action={passwordless?undefined:()=>open('password')}/>
 <Row icon={Monitor} title="Signed-in devices" description="Manage your active sessions." action={()=>open('sessions')}/>
 </Card>
 <Card icon={Bell} title="Notifications" description="Choose the updates you want to receive.">
 <Row icon={Package} title="Order updates" description="Optional order status emails. Essential transaction and security messages are unaffected.">{data?<Toggle label="Order updates" value={data.preferences.orderUpdates} disabled={busy} onChange={v=>update('orderUpdates',v)}/>:(loadFailed?<button type="button" className="ba07-retry" onClick={()=>{setError('');setReload(v=>v+1)}}>Retry</button>:<span className="ba07-switch-skeleton" role="status" aria-label="Loading notification preference"/>)}</Row>
 <Row icon={Tag} title="Offers & promotions" description="Save your consent for optional shopping offers.">{data?<Toggle label="Offers and promotions" value={data.preferences.offers} disabled={busy} onChange={v=>update('offers',v)}/>:(loadFailed?<button type="button" className="ba07-retry" onClick={()=>{setError('');setReload(v=>v+1)}}>Retry</button>:<span className="ba07-switch-skeleton" role="status" aria-label="Loading notification preference"/>)}</Row>
 </Card>
 <Card icon={Database} title="Privacy & data" description="Manage your personal information and account data.">
 <Row icon={Download} title="Download my data" description="Get a PDF copy of your available personal information." action={()=>open('EXPORT')}/>
 <Row icon={Trash2} title="Delete account" danger description={pending('DELETE')?'Request pending review.':'Request permanent account deletion.'} action={()=>open('DELETE')}/>
 </Card>
 {panel&&<BuyerDrawer key={panel} title={({password:'Change password',sessions:'Signed-in devices',EXPORT:exportFile?'Your data is ready':!exportChoosing&&exportId?'Verify your identity':'Download my data',DELETE:'Delete account'})[panel]} description={({password:'Update your password to keep your account secure.',sessions:'Manage where you are signed in.',EXPORT:exportFile?'Save a private copy of your STORVEX account data.':!exportChoosing&&exportId?'Confirm this download with your registered email.':'Get a copy of your available personal information.',DELETE:'Request permanent account deletion.'})[panel]} icon={({password:ShieldCheck,sessions:Monitor,EXPORT:Download,DELETE:Trash2})[panel]} busy={busy} onClose={()=>open('')} formId="ba07-password-form" onSubmit={panel==='password'?savePassword:undefined} footer={panel==='password'?<button className="svx-bd-primary" type="submit" form="ba07-password-form" disabled={busy||!password.currentPassword||score!==rules.length||!match}>{busy?'Updating…':'Update password'}</button>:panel==='EXPORT'?(exportFile?null:<button type="button" className="svx-bd-primary" disabled={busy||(!exportChoosing&&exportId?exportCode.length!==6:!exportId&&remaining>0)} onClick={continueExport}>{busy?(exportAction==='VERIFY'?'Verifying…':'Sending…'):!exportChoosing&&exportId?'Verify & download':!exportId&&remaining>0?`Continue in ${remaining}s`:'Send verification code'}</button>):panel==='DELETE'&&!pending(panel)?<button type="button" className="svx-bd-primary" disabled={!confirmed||busy||!data} onClick={()=>privacy(panel)}>Submit request</button>:null}>
 {error&&<p role="alert" className="svx-bd-error">{error}</p>}
 {panel==='password'&&<>{[['currentPassword','Current password','current-password'],['newPassword','New password','new-password'],['confirm','Confirm new password','new-password']].map(([key,label,auto])=><div key={key}><label>{label}<span className="svx-bd-field"><input required type={visible[key]?'text':'password'} autoComplete={auto} value={password[key]} onChange={e=>setPassword(p=>({...p,[key]:e.target.value}))}/><button type="button" className="svx-bd-eye" aria-label={(visible[key]?'Hide ':'Show ')+label.toLowerCase()} onClick={()=>setVisible(v=>({...v,[key]:!v[key]}))}>{visible[key]?<EyeOff size={18}/>:<Eye size={18}/>}</button></span></label>{key==='newPassword'&&<><div className="svx-bd-meter" aria-label={`${score} of ${rules.length} password requirements met`}>{rules.map(([name],i)=><i key={name} data-ok={i<score}/>)}<small>{score===rules.length?'Requirements met':`${score}/${rules.length}`}</small></div><ul className="svx-bd-rules">{rules.map(([name,ok])=><li key={name} data-ok={ok}>{ok?<CheckCircle2 size={14}/>:<Circle size={14}/>} {name}</li>)}</ul></>}{key==='confirm'&&password.confirm&&<p className="svx-bd-match" data-ok={match}>{match?'Passwords match':'Passwords do not match'}</p>}</div>)}<div className="svx-bd-note"><Lock size={18}/>Never share your password with anyone.</div></>}
 {panel==='sessions'&&<DeviceList sessions={sessions} busy={busy} onRevoke={revoke} onRetry={()=>open('sessions')}/>}
 {panel==='EXPORT'&&<div className="ba-export">
 {exportFile?<div className="ba-export-result"><span className="ba-export-success-icon"><CheckCircle2 size={30}/></span><h3>File ready to download</h3><p>Your PDF document is ready. Check your downloads or save another copy below.</p><div className="ba-export-file"><FileText size={22}/><span>{exportFile.name}</span></div><button type="button" className="svx-bd-secondary ba-export-again" onClick={()=>{try{saveFile(exportFile);setError('')}catch{setError('Could not start the download. Please try again.')}}}><Download size={17}/>Download again</button><div className="svx-bd-note"><Lock size={18}/>Keep this file private. It contains personal information.</div></div>:
 exportChoosing?<>
 <div className="ba-export-file"><FileText size={24}/><div><strong>Personal information report (PDF)</strong><p>Easy to read, save and print.</p></div></div>
 <div className="ba-export-included"><h3>Information included</h3><ul>{['Personal and contact information','Account-linked order history','Reviews and comments','Notification preferences','Session and privacy request history'].map(label=><li key={label}><CheckCircle2 size={16}/>{label}</li>)}</ul><p className="ba-export-scope">Saved items stored only on your device are not included. Other information may be available through support.</p></div>
 <div className="svx-bd-note"><ShieldCheck size={19}/><span>For your security, verify your identity before we prepare the file.</span></div>
 </>:<>
 <div className="ba-export-delivery"><span className="ba-export-format-icon"><Mail size={23}/></span><div><strong>Check your email</strong><p>We sent a six-digit verification code to <b>{maskedEmail}</b>.</p></div></div>
 <label className="ba-export-otp-label" htmlFor="ba-export-code">Verification code</label>
 <div className="ba-export-otp" data-disabled={busy}><div className="ba-export-slots" aria-hidden="true">{Array.from({length:6},(_,i)=><span key={i} data-active={i===Math.min(exportCode.length,5)}>{exportCode[i]||''}</span>)}</div><input ref={otpInput} id="ba-export-code" type="text" inputMode="numeric" autoComplete="one-time-code" aria-describedby="ba-export-code-help" value={exportCode} disabled={busy} onChange={e=>enterExportCode(e.target.value)} onPaste={e=>{e.preventDefault();enterExportCode(e.clipboardData.getData('text'))}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void downloadExport('VERIFY')}}}/></div>
 <p id="ba-export-code-help" className="ba-export-scope">The code expires after 10 minutes. Verification starts automatically after six digits.</p>
 {busy&&<p className="ba-export-progress" role="status">{exportAction==='START'?'Sending a new verification code…':'Verifying your request and preparing your file…'}</p>}
 <div className="ba-export-resend"><span>Didn't receive the code?</span><button type="button" disabled={busy||remaining>0} onClick={()=>downloadExport('START')}>{remaining>0?`Resend in ${remaining}s`:'Resend code'}</button></div>
 <div className="svx-bd-note"><Lock size={18}/><span>This code is only for your personal data download.</span></div>
 </>}
 </div>}
 {panel==='DELETE'&&<><p>This submits a deletion request for review. Your account and transaction records are not immediately deleted.</p>{pending(panel)?<p>Pending request: {pending(panel).id}</p>:<label className="ba07-confirm"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I confirm this request.</label>}</>}

 </BuyerDrawer>}
 </div>
}
