import {useEffect,useId,useRef,useState} from 'react';
import {X} from 'lucide-react';
import './MarketplaceBuyerDrawer.css';
export default function BuyerDrawer({title,description,icon:Icon,busy=false,onClose,children,footer,formId,onSubmit,className=''}){
 const ref=useRef(null),timer=useRef(null),outside=useRef(false),closingRef=useRef(false),closeLatest=useRef(onClose),busyLatest=useRef(busy),titleId=useId(),descId=useId();
 const [closing,setClosing]=useState(false);
 closeLatest.current=onClose;busyLatest.current=busy;
 useEffect(()=>{const d=ref.current,trigger=document.activeElement,overflow=document.body.style.overflow;closingRef.current=false;setClosing(false);d.showModal();document.body.style.overflow='hidden';d.querySelector('[data-drawer-close]')?.focus({preventScroll:true});return()=>{clearTimeout(timer.current);if(d.open)d.close();document.body.style.overflow=overflow;if(trigger instanceof HTMLElement&&trigger.isConnected)trigger.focus({preventScroll:true});}},[]);
 function dismiss(){if(busyLatest.current||closingRef.current)return;closingRef.current=true;setClosing(true);const finish=()=>closeLatest.current();if(window.matchMedia('(prefers-reduced-motion: reduce)').matches)finish();else timer.current=setTimeout(finish,200);}
 function backdrop(e){if(e.target!==e.currentTarget)return false;const r=e.currentTarget.getBoundingClientRect();return e.clientX<r.left||e.clientX>=r.right||e.clientY<r.top||e.clientY>=r.bottom;}
 return <dialog ref={ref} className={'svx-buyer-drawer '+className} aria-labelledby={titleId} aria-describedby={description?descId:undefined} data-closing={closing?'true':'false'} onCancel={e=>{e.preventDefault();dismiss()}} onPointerDown={e=>{outside.current=e.button===0&&backdrop(e)}} onPointerCancel={()=>{outside.current=false}} onClick={e=>{const close=outside.current&&backdrop(e);outside.current=false;if(close)dismiss()}}>
 <div className="svx-bd-shell" inert={closing?true:undefined}>
 <header className="svx-bd-header"><div className="svx-bd-top">{Icon?<span className="svx-bd-icon"><Icon size={24}/></span>:<span/>}<button type="button" data-drawer-close className="svx-bd-close" aria-label="Close drawer" disabled={busy} onClick={dismiss}><X size={20}/></button></div><h2 id={titleId}>{title}</h2>{description&&<p id={descId}>{description}</p>}</header>
 <div className="svx-bd-body">{onSubmit?<form id={formId} onSubmit={onSubmit}>{children}</form>:children}</div>
 <footer className="svx-bd-footer"><button type="button" className="svx-bd-secondary" disabled={busy} onClick={dismiss}>{footer?'Cancel':'Close'}</button>{footer}</footer>
 </div></dialog>
}
