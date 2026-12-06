// Accidental transcription error check for the ASCII tool-result envelope.
export function unseePieceChecksum(text){
  let value=2166136261;
  for(let i=0;i<text.length;i++)value=Math.imul(value^text.charCodeAt(i),16777619);
  return (value>>>0).toString(16).padStart(8,'0');
}
