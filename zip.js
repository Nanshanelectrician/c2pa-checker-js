/* Minimal ZIP writer (store / no compression).
 * Images are already compressed, so store mode is lossless and fast.
 * Pure browser JS, no dependencies, no upload.
 */
(function(global){
  'use strict';

  var encoder=new TextEncoder();

  function crc32(buf){
    var table=crc32.table;
    if(!table){
      table=crc32.table=new Uint32Array(256);
      for(var n=0;n<256;n++){
        var c=n;
        for(var k=0;k<8;k++) c=(c&1)?(0xEDB88320^(c>>>1)):(c>>>1);
        table[n]=c>>>0;
      }
    }
    var crc=0xFFFFFFFF;
    for(var i=0;i<buf.length;i++) crc=table[(crc^buf[i])&0xFF]^(crc>>>8);
    return (crc^0xFFFFFFFF)>>>0;
  }

  function dosTime(d){
    var time=((d.getHours()&31)<<11)|((d.getMinutes()&63)<<5)|((d.getSeconds()/2)&31);
    var date=(((d.getFullYear()-1980)&127)<<9)|(((d.getMonth()+1)&15)<<5)|(d.getDate()&31);
    return {time:time,date:date};
  }

  /* entries: [{name:string, data:Uint8Array}] */
  function makeZip(entries){
    var chunks=[], central=[], offset=0;
    var now=dosTime(new Date());

    entries.forEach(function(e){
      var nameBytes=encoder.encode(e.name);
      var data=e.data;
      var crc=crc32(data);
      var t=now.time, dt=now.date;

      var local=new Uint8Array(30+nameBytes.length);
      var lv=new DataView(local.buffer);
      lv.setUint32(0,0x04034b50,true);
      lv.setUint16(4,20,true);          // version needed
      lv.setUint16(6,0x0800,true);      // UTF-8 flag
      lv.setUint16(8,0,true);           // store
      lv.setUint16(10,t,true);
      lv.setUint16(12,dt,true);
      lv.setUint32(14,crc,true);
      lv.setUint32(18,data.length,true);
      lv.setUint32(22,data.length,true);
      lv.setUint16(26,nameBytes.length,true);
      lv.setUint16(28,0,true);
      local.set(nameBytes,30);

      chunks.push(local,data);

      var cd=new Uint8Array(46+nameBytes.length);
      var cv=new DataView(cd.buffer);
      cv.setUint32(0,0x02014b50,true);
      cv.setUint16(4,20,true);          // version made by
      cv.setUint16(6,20,true);          // version needed
      cv.setUint16(8,0x0800,true);
      cv.setUint16(10,0,true);
      cv.setUint16(12,t,true);
      cv.setUint16(14,dt,true);
      cv.setUint32(16,crc,true);
      cv.setUint32(20,data.length,true);
      cv.setUint32(24,data.length,true);
      cv.setUint16(28,nameBytes.length,true);
      cv.setUint16(30,0,true);
      cv.setUint16(32,0,true);
      cv.setUint16(34,0,true);
      cv.setUint16(36,0,true);
      cv.setUint32(38,0,true);
      cv.setUint32(42,offset,true);
      cd.set(nameBytes,46);
      central.push(cd);

      offset+=local.length+data.length;
    });

    var centralSize=central.reduce(function(s,c){return s+c.length;},0);
    var end=new Uint8Array(22);
    var ev=new DataView(end.buffer);
    ev.setUint32(0,0x06054b50,true);
    ev.setUint16(4,0,true);
    ev.setUint16(6,0,true);
    ev.setUint16(8,entries.length,true);
    ev.setUint16(10,entries.length,true);
    ev.setUint32(12,centralSize,true);
    ev.setUint32(16,offset,true);
    ev.setUint16(20,0,true);

    var all=chunks.concat(central,[end]);
    var total=all.reduce(function(s,c){return s+c.length;},0);
    var out=new Uint8Array(total), pos=0;
    all.forEach(function(c){ out.set(c,pos); pos+=c.length; });
    return out;
  }

  async function downloadAll(items,zipName){
    var entries=[];
    for(var i=0;i<items.length;i++){
      var it=items[i];
      var buf=await it.blob.arrayBuffer();
      entries.push({name:it.name,data:new Uint8Array(buf)});
    }
    var zip=makeZip(entries);
    var blob=new Blob([zip],{type:'application/zip'});
    var url=URL.createObjectURL(blob);
    var a=document.createElement('a');
    a.href=url;
    a.download=zipName||'MarkProof.zip';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function(){ URL.revokeObjectURL(url); },2000);
  }

  global.MarkProofZip={makeZip:makeZip,downloadAll:downloadAll};
})(window);
