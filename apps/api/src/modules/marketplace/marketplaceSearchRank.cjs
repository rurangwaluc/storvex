"use strict";
// Bounded public-catalogue matching. No private fields or external service.
const normalize = value => String(value || "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
function distance(a,b) {
  if (Math.abs(a.length-b.length)>2) return 3;
  let prev=Array.from({length:b.length+1},(_,i)=>i), older=null;
  for(let i=1;i<=a.length;i++) {
    const cur=[i];
    for(let j=1;j<=b.length;j++) {
      cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1));
      if(older && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1]) cur[j]=Math.min(cur[j],older[j-2]+1);
    }
    older=prev; prev=cur;
  }
  return prev[b.length];
}
function searchRank(product, query) {
  const q=normalize(query);
  if(!q) return 0;
  const title=normalize(product.title);
  const fields=[product.title,product.brand,product.category,product.subcategory,product.leafCategory,product.seller?.name].map(normalize);
  const primary=fields.join(" ");
  if(title===q) return 0;
  if(title.startsWith(q)) return 1;
  if(title.includes(q)) return 2;
  if(fields.some(f=>f.includes(q))) return 3;
  if(normalize(product.description).includes(q)) return 4;
  const terms=q.split(" ");
  if(terms.length>12) return -1;
  const words=[...new Set(primary.split(" ").filter(Boolean))].slice(0,200);
  let edits=0;
  for(const term of terms) {
    if(words.some(w=>w===term || (term.length>=2 && !/\d/.test(term) && w.startsWith(term)))) continue;
    if(term.length<4 || term.length>32 || /\d/.test(term)) return -1;
    const threshold=term.length>=8?2:1;
    let best=3;
    for(const word of words) {
      if(word.length>34 || /\d/.test(word)) continue;
      best=Math.min(best,distance(term,word));
      if(best===0) break;
    }
    if(best>threshold) return -1;
    edits+=best;
    if(edits>2) return -1;
  }
  return edits ? 10+edits : 5;
}
module.exports={searchRank,distance,normalize};
