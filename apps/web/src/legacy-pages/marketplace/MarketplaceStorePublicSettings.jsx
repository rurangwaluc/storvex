import React from 'react';
import './MarketplaceStorePublicSettings.css';
const labels={returns:'Returns',exchanges:'Exchanges',cancellations:'Cancellations',warranty:'Warranty and product support'};
const days=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'];
export default function MarketplaceStorePublicSettings({store,compact=false}){
  if(!store)return null;
  const policies=Object.entries(labels).filter(([k])=>store.policies?.[k]);
  const hours=store.businessHours?.enabled?store.businessHours.days:[];
  if(!policies.length&&!hours.length&&!store.publicEmail)return null;
  return <div className={'svx-mp07-public-info'+(compact?' is-compact':'')}>
    {store.publicEmail&&<p><strong>Email:</strong> <a href={'mailto:'+encodeURIComponent(store.publicEmail)}>{store.publicEmail}</a></p>}
    {hours.length>0&&<details><summary>Business hours</summary><div className="svx-mp07-public-hours">{hours.map(d=><div key={d.day}><span>{days[d.day]}</span><span>{d.enabled?`${d.open} – ${d.close}`:'Closed'}</span></div>)}</div></details>}
    {policies.length>0&&<details><summary>Store policies</summary>{policies.map(([k,label])=><div key={k}><strong>{label}</strong><p>{store.policies[k]}</p></div>)}</details>}
  </div>;
}
