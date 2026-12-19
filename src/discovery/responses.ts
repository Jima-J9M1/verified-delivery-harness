import { z } from "zod";

const record=z.record(z.string(),z.unknown());

// Treat both service layouts as evidence. Never turn inconsistent identifiers
// or competing messages into an automatically executable claim.
export function ticketFields(input:unknown, expectedId?:string){
  const outer=record.parse(input);
  const inner=outer.ticket===undefined ? {} : record.parse(outer.ticket);
  const merged={...outer,...inner};
  delete merged.ticket;
  for(const field of ["ticket_id","order_id","customer","subscription_id","text","status","merged_into","channel","kind"]){
    const values=[outer[field],inner[field]].filter(x=>x!==undefined&&x!==null);
    if(values.some(x=>typeof x!=="string"))throw Error("Invalid ticket "+field);
    const unique=new Set((values as string[]).map(x=>x.trim()).filter(Boolean));
    if(unique.size>1)throw Error("Conflicting ticket "+field);
    if(unique.size)merged[field]=[...unique][0];
  }
  if(expectedId && merged.ticket_id && merged.ticket_id!==expectedId)throw Error("Unexpected ticket ID");
  return merged;
}

export function normalizeResponse(name:string,input:unknown,args:Record<string,unknown>){
  if(name!=="helpdesk_get_ticket")return input;
  const outer=record.parse(input);
  const fields=ticketFields(input,typeof args.ticket_id==="string"?args.ticket_id:undefined);
  return outer.ticket===undefined?fields:{...fields,ticket:fields};
}
