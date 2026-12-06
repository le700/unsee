// Browser-tool JavaScript. The host receipt is data, including after a reset.
function unseeCuaSession(workTab,viewerTab,{pieceChars=1600}={}) {
  if(!Number.isSafeInteger(pieceChars)||pieceChars<256||pieceChars>16000)throw Error('invalid_piece_size');
  if(!workTab?.id||!viewerTab?.id||workTab.id===viewerTab.id)throw Error('distinct_tabs_required');
  const relay=unseeCreateDiskRelay({workTab,viewerTab},{},unseePrepareCommentView);
  let packet=null, text='', ready=null;
  // ASCII JSON preserves Unicode and lone surrogates across terminal/tool boundaries.
  const ascii=value=>JSON.stringify(value).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  function piece(index){
    const size=pieceChars,total=Math.ceil(text.length/size);
    if(!packet||!Number.isSafeInteger(index)||index<0||index>=total)throw Error('invalid_piece');
    const chunk=text.slice(index*size,(index+1)*size);
    return {binding:packet.binding,base:packet.base,requestId:packet.requestId,index,total,chunk,
      checksum:unseePieceChecksum(chunk)};
  }
  return Object.freeze({piece,async step(receipt){
    if(packet&&receipt.requestId===packet.requestId&&receipt.revision===packet.base+1){
      relay.accept(receipt);packet=null;text='';
    }
    const result=await relay.next(receipt);
    if(result.status==='needs_disk_commit'){
      packet=result.packet;text=ascii(packet);
      return piece(0);
    }
    packet=null;text='';
    if(result.status==='needs_disk_part')return result;
    ready=result;
    return {status:'ready',observedComments:ready.observedComments,coverage:ready.coverage,
      prompts:ready.prompts.length,revision:receipt.revision};
  },prompt(index){
    if(!ready||!Number.isSafeInteger(index)||index<0||index>=ready.prompts.length)throw Error('invalid_prompt');
    return ready.prompts[index];
  }});
}
