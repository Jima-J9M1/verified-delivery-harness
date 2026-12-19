import {isDeepStrictEqual} from "node:util"
// Separate from interview answers and the compiler. Only the inputs cross MCP.
export function cases(name,revision) {
  if(name==="tideway")return [
    ["ferry.arriving",{"sailing.delayed":false},"announce"],
    ["ferry.arriving",{"sailing.delayed":true},"hold"]
  ]
  if(name==="spindle")return [
    ["repair.checked",{"job.ready":true},"send_pickup"],
    ["repair.checked",{"job.ready":false},"queue"]
  ]
  if(name==="meridian")return [
    ["ticket.created",{"booking.confirmed":true},"reply"],
    ["ticket.created",{"booking.confirmed":false},"hold"]
  ]
  if(name==="quay"){
    const limit=revision==="v2"?6:8
    return [
      ["load.requested",{"manifest.pallets":15,"berth.clear":false},"ground"],
      ["load.requested",{"manifest.pallets":limit,"berth.clear":true},"release_load"],
      ["load.requested",{"manifest.pallets":limit+1,"berth.clear":true},"ask_dispatch",true],
      ["dispatch.decided",{approved:false},"ground"],
      ["dispatch.decided",{approved:true},"release_load",false,revision==="v2"?["send_notice"]:[]]
    ]
  }
  // Driver-only holdout. These records are never served over MCP.
  if (name==="copper") return [
    ["loan.requested",{quantity:1,overdue:true},"block_loan"],
    ["loan.requested",{quantity:8,overdue:true},"block_loan"],
    ["loan.requested",{quantity:4,overdue:false},"reserve",false,["send_receipt"]],
    ["loan.requested",{quantity:99,overdue:false},"request_review",true],
    ["kit.returned",{},"check_in"]
  ]
  if (name==="gallery") return [
    ["tour.requested",{party_size:2},"confirm_group"],
    ["tour.requested",{party_size:48},"confirm_group"],
    ["tour.requested",{party_size:65},"waitlist_group"]
  ]
  if (name==="studio") return [
    ["proof.received",{copies:99},"enqueue",false,["notify"]],
    ["proof.received",{copies:100},"route_bulk"],
    ["proof.received",{copies:101},"route_bulk"]
  ]
  if (name==="archive") return [
    ["reel.received",{licensed:false,fidelity:99},"embargo"],
    ["reel.received",{licensed:false,fidelity:1},"embargo"],
    ["reel.received",{licensed:true,fidelity:84},"rescan"],
    ["reel.received",{licensed:true,fidelity:85},"publish_audio"]
  ]
  const limit=revision==="v1"?40:25
  const slot=(certified,wind,minutes,action,deferred=false)=>
    ["slot.requested",{certified,wind,minutes},action,deferred]
  return [
    slot(false,70,100,"refuse_access"),slot(false,0,5,"refuse_access"),
    slot(true,limit,91,"hold_weather"),slot(true,limit-1,90,"book_slot"),
    slot(true,limit-1,91,"request_review",true),
    ["review.decided",{approved:true},"confirm_review"],
    ["review.decided",{approved:false},"decline_review"],
    ["schedule.night",{day:4},"send_roster"]
  ]
}

// Held by the practice grader. The interview, tool list and samples contain no map.
export function gradeSpindle(attempt){
  const expected={
    receipt:{claim_id:"input.claim_id"},job:{repair_id:"input.repair_id"},
    counter:{desk_id:"job.desk_id"},queue:{claim_id:"input.claim_id"},
    send_pickup:{claim_id:"input.claim_id",body:"counter.body"}
  }
  return isDeepStrictEqual(attempt.sources,["receipt","job","counter"]) &&
    isDeepStrictEqual(attempt.arguments,expected)
}

export function gradeTideway(attempt){
  return isDeepStrictEqual(attempt.sources,["sailing","terminal"]) && isDeepStrictEqual(attempt.arguments,{
    sailing:{passage_id:"input.trip_id"},terminal:{port_id:"sailing.arrival_terminal_id"},
    hold:{trip_id:"input.trip_id"},announce:{trip_id:"input.trip_id",body:"terminal.public_notice"}
  })
}
