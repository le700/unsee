// Static CUA declarations. Supply a dedicated Mousepad window in this private Work.
function unseeEditorTransport(editor, exchange, binding) {
  if (!/^\/workspace\/(?:[\w-]+\/)+editor$/.test(exchange) || !/^[0-9a-f]{64}$/.test(binding)) {
    throw Error('invalid_editor_location');
  }
  const ascii = value => JSON.stringify(value).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  async function view(match) {
    const start = Date.now();
    do {
      const tree = await editor.getAXState({emit:false});
      if (match(tree)) return tree;
    } while (Date.now()-start < 5000);
    throw Error('editor_state_unconfirmed');
  }
  const frame = (tree,path) => tree.split('\n').some(line=>line.endsWith(' frame '+path+' - Mousepad'));
  const editable = tree => /text \(focused, settable\)/.test(tree);
  async function bindAnchor() {
    // Cancel only this dedicated window's interrupted file chooser. Never
    // submit an unknown dialog or save/discard another document.
    let current = await editor.getAXState({emit:false});
    if (/file chooser (Save As|Open File)/.test(current)) {
      await editor.pressKey('Escape');
      current=await view(t=>t.includes('frame ') && t.includes(' - Mousepad'));
    }
    if (!current.includes(' - Mousepad') || !current.includes('page tab')) throw Error('dedicated_editor_required');
    const path=exchange+'/anchor.txt';
    if (!frame(current,path)) {
      await editor.pressKey('Control_L+o');
      await view(t=>t.includes('file chooser Open File'));
      await editor.pressKey('Control_L+l');
      await view(editable);
      await editor.typeText(path);
      await editor.pressKey('Return');
      current=await view(t=>frame(t,path));
    }
    if (!current.includes('Unsee private capture editor '+binding)) throw Error('editor_anchor_mismatch');
  }
  const stats = {exchanges:0, charsSent:0, charsReceived:0, elapsedMs:0};
  return {stats, bindAnchor, async send(command) {
    const start = Date.now();
    const id = Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    const data = ascii(command);
    const wire = JSON.stringify({id,binding,data,sum:unseePieceChecksum(data)});
    const input = exchange+'/in-'+id+'.json', output = exchange+'/ack-'+id+'.json';
    // Check the private anchor tab before issuing keystrokes. It keeps the window
    // alive when the editor closes an exchange document or restarts a request.
    const initial = await editor.getAXState({emit:false});
    if (!initial.includes('Unsee private capture editor '+binding) ||
        !initial.includes('page tab') || !initial.includes('Mousepad')) throw Error('dedicated_editor_required');
    // Only type into a new empty document in the caller's dedicated editor.
    await editor.pressKey('Control_L+n');
    await view(t=>/frame Untitled.* - Mousepad/.test(t) && /text \(focused, settable\)\s*\n/.test(t));
    await editor.typeText(wire);
    await editor.pressKey('Control_L+Shift_L+s');
    await view(t=>t.includes('file chooser Save As') && t.includes('Name:') && editable(t));
    await editor.typeText(input);
    await editor.pressKey('Return');
    await view(t=>frame(t,input));
    // Return to the dedicated anchor document after each transient file.
    await editor.pressKey('Control_L+w');
    await view(t=>t.includes('frame ') && !frame(t,input));
    await editor.pressKey('Control_L+o');
    await view(t=>t.includes('file chooser Open File'));
    await editor.pressKey('Control_L+l');
    await view(editable);
    await editor.typeText(output);
    await editor.pressKey('Return');
    const tree = await view(t=>frame(t,output));
    const match = tree.match(/text \(focused, settable\) (\{[^\n]*\})/);
    if (!match) throw Error('editor_receipt_truncated');
    const ack = JSON.parse(match[1]);
    if (ack.id!==id || ack.binding!==binding || typeof ack.data!=='string' ||
        unseePieceChecksum(ack.data)!==ack.sum) throw Error('editor_receipt_mismatch');
    await editor.pressKey('Control_L+w');
    stats.exchanges++; stats.charsSent+=wire.length;
    stats.charsReceived+=match[1].length; stats.elapsedMs+=Date.now()-start;
    const receipt = JSON.parse(ack.data);
    if (receipt.error) throw Error(receipt.error);
    if (receipt.status!=='piece_saved' && receipt.binding!==binding) throw Error('editor_request_binding_changed');
    return receipt;
  }};
}

// One scan slice or one bounded exchange per next(). No account action on resume.
function unseeEditorCapture(tabs, transport, executionHost={}, pieceChars=16000) {
  if (!Number.isSafeInteger(pieceChars)||pieceChars<256||pieceChars>16000) throw Error('invalid_piece_size');
  const relay = unseeOpenDiskRelay(tabs,executionHost);
  let receipt, packet, text, restore, index=0, active=false;
  return {host:relay.host, async next() {
    if (active) throw Error('capture_call_active');
    active=true;
    try {
      if (!receipt) {
        receipt=await transport.send({verb:'status'});
        return {status:'checkpoint_loaded',revision:receipt.revision,observedComments:receipt.rows};
      }
      if (!packet) {
        const result=restore || await relay.next(receipt);
        if (result.status==='needs_disk_part') {
          restore=result;
          receipt=await transport.send({verb:'part',revision:result.revision,part:result.part});
          restore=null;
          return {status:'restoring_checkpoint',revision:receipt.revision,part:receipt.part,parts:receipt.parts};
        }
        if (result.status!=='needs_disk_commit') return result;
        packet=result.packet;
        text=JSON.stringify(packet).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
        index=0;
      }
      const total=Math.ceil(text.length/pieceChars);
      const chunk=text.slice(index*pieceChars,(index+1)*pieceChars);
      const ack=await transport.send({verb:'piece',piece:{binding:packet.binding,base:packet.base,
        requestId:packet.requestId,index,total,chunk,checksum:unseePieceChecksum(chunk)}});
      if (ack.status==='piece_saved') {
        if (ack.requestId!==packet.requestId||ack.index!==index||ack.base!==packet.base||ack.total!==total||index+1>=total) {
          throw Error('editor_piece_unconfirmed');
        }
        index++;
        return {status:'staging',revision:packet.base,piecesSaved:index,total};
      }
      relay.accept(ack);
      receipt=ack;packet=null;text=null;
      return {status:'checkpoint_saved',revision:ack.revision,observedComments:ack.rows,verified:ack.verified};
    } finally {active=false;}
  }};
}
