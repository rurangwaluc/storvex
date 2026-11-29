import { useQuery } from '@tanstack/react-query';
import { marketplaceCustomerRequest, getMarketplaceCustomerToken } from '../../services/marketplaceCustomerAuth';
export const photoKey=(id,token)=>['marketplace','customer','ba06-photo',id,token];
export function useBuyerPhoto(id){
  const token=getMarketplaceCustomerToken();
  return useQuery({queryKey:photoKey(id,token),enabled:!!id&&!!token,queryFn:({signal})=>marketplaceCustomerRequest('/marketplace/customer/profile-photo',{token,signal}),staleTime:60000,gcTime:0,retry:false});
}
export function BuyerPhoto({id,initial}){
  const q=useBuyerPhoto(id); const photo=q.data?.photo;
  return photo&&/^data:image\/webp;base64,/.test(photo)?<img src={photo} alt="" style={{width:'100%',height:'100%',objectFit:'cover',borderRadius:'50%'}}/>:initial;
}
