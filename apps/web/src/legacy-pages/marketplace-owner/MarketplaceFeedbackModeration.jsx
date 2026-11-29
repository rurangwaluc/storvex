import {useState} from 'react';
import MarketplaceOwnerHeader from './MarketplaceOwnerHeader';
import MarketplacePendingFeedback from './MarketplacePendingFeedback';
import {ReviewsWorkspace} from './MarketplaceReviews';
import './MarketplaceOwner.css';
export default function MarketplaceFeedbackModeration(){const [settings,setSettings]=useState(false);return <div className="svx-market-owner-page mp05"><div className="svx-market-owner-shell"><MarketplaceOwnerHeader description="Manage your online store, product visibility and performance."/>{settings?<><div className="mp05-heading"><h2>Review settings</h2><button onClick={()=>setSettings(false)}>Back to reviews</button></div><p>Customer feedback is currently subject to approval before publication. Apply the same moderation standards to positive and negative reviews. Seller replies are public.</p><MarketplacePendingFeedback/></>:<ReviewsWorkspace onSettings={()=>setSettings(true)}/>}</div></div>}
