/* MarkProof local removal engine.
 * All operations run in the browser. No image leaves the device.
 *
 * Layers:
 *   1. Metadata stripping — deterministic, byte-level, lossless
 *   2. Micro-resample     — non-integer scale + sub-pixel shift
 *   3. Camera-like noise  — luminance-adaptive, luma/chroma separated
 *   4. Frequency shaping  — structured high-frequency perturbation (256² FFT)
 */
(function(global){
  'use strict';

  // ---------------------------------------------------------------- meta
  var META_MARKERS={
    APP1:0xE1, APP11:0xEB, APP13:0xED, COM:0xFE
  };

  function stripJPEG(buf){
    var u=new Uint8Array(buf);
    if(u[0]!==0xFF || u[1]!==0xD8) return null;
    var out=[], pos=2, removed=[], kept=0;
    out.push(0xFF,0xD8);
    while(pos+4<=u.length){
      if(u[pos]!==0xFF){ pos++; continue; }
      var marker=u[pos+1];
      if(marker===0xD9 || marker===0xDA){ // EOI or SOS — rest is pixel data
        for(var k=pos;k<u.length;k++) out.push(u[k]);
        break;
      }
      var len=(u[pos+2]<<8)|u[pos+3];
      if(len<2 || pos+2+len>u.length) break;
      var segEnd=pos+2+len, payload=pos+4;
      var str='';
      for(var i=payload;i<Math.min(segEnd,payload+40);i++) str+=String.fromCharCode(u[i]);
      var hit=null;
      if(marker===META_MARKERS.APP1 && /Exif\x00\x00|http:\/\/ns\.adobe\.com\/xap\/1\.0\//i.test(str)) hit='APP1 Exif/XMP';
      else if(marker===META_MARKERS.APP11 && /jumb|c2pa/i.test(str)) hit='APP11 C2PA/JUMBF';
      else if(marker===META_MARKERS.APP13 && /Photoshop|IPTC/i.test(str)) hit='APP13 IPTC';
      else if(marker===META_MARKERS.COM) hit='COM comment';
      if(hit){
        removed.push(hit);
      } else {
        for(var j=pos;j<segEnd;j++) out.push(u[j]);
        kept++;
      }
      pos=segEnd;
    }
    return {bytes:new Uint8Array(out),removed:removed};
  }

  var PNG_TEXT={0x74455874:'tEXt',0x69545874:'iTXt',0x7A545874:'zTXt',0x65584966:'eXIf'};
  function stripPNG(buf){
    var u=new Uint8Array(buf);
    var sig=[137,80,78,71,13,10,26,10];
    for(var s=0;s<8;s++) if(u[s]!==sig[s]) return null;
    var out=[], pos=8, removed=[];
    for(var q=0;q<8;q++) out.push(u[q]);
    while(pos+12<=u.length){
      var len=(u[pos]<<24)|(u[pos+1]<<16)|(u[pos+2]<<8)|u[pos+3];
      var type=(u[pos+4]<<24)|(u[pos+5]<<16)|(u[pos+6]<<8)|u[pos+7];
      var total=12+len;
      if(pos+total>u.length) break;
      var name=PNG_TEXT[type];
      if(name || type===0x63614258){ // caBX
        removed.push(name||'C2PA chunk');
      } else {
        for(var k=pos;k<pos+total;k++) out.push(u[k]);
      }
      pos+=total;
      if(type===0x49454E44) break; // IEND
    }
    return {bytes:new Uint8Array(out),removed:removed};
  }

  async function stripMetadata(file){
    var buf=await file.arrayBuffer();
    var res=null, type='';
    if(buf.byteLength>4){
      var u=new Uint8Array(buf);
      if(u[0]===0xFF && u[1]===0xD8){ res=stripJPEG(buf); type='JPEG'; }
      else if(u[0]===137 && u[1]===80){ res=stripPNG(buf); type='PNG'; }
    }
    if(!res) return {blob:file,removed:[],type:'unsupported'};
    if(!res.removed.length) return {blob:file,removed:[],type:type};
    return {blob:new Blob([res.bytes],{type:file.type}),removed:res.removed,type:type};
  }

  // ---------------------------------------------------------------- ops A
  async function microResample(blob,opts){
    opts=opts||{};
    var scale=opts.scale||1.004, deg=opts.deg||-0.65;
    var bmp=await createImageBitmap(blob);
    var W=bmp.width,H=bmp.height;
    var c=document.createElement('canvas'); c.width=W; c.height=H;
    var x=c.getContext('2d',{willReadFrequently:true});
    // opaque white base prevents transparent edges from darkening the output
    x.fillStyle='#FFFFFF'; x.fillRect(0,0,W,H);
    x.imageSmoothingEnabled=true; x.imageSmoothingQuality='high';
    x.translate(W/2,H/2);
    x.rotate(deg*Math.PI/180);
    x.scale(scale,scale);
    x.translate(0.37,-0.29);
    x.drawImage(bmp,-W/2,-H/2);
    bmp.close && bmp.close();
    return canvasToBlob(c);
  }

  // ---------------------------------------------------------------- ops B
  function gauss(){
    return (Math.random()+Math.random()+Math.random()-1.5)*1.414;
  }
  async function cameraNoise(blob,opts){
    opts=opts||{};
    var intens=opts.intensity||0.018, cr=opts.colorRatio||0.35;
    var bmp=await createImageBitmap(blob);
    var W=bmp.width,H=bmp.height;
    var c=document.createElement('canvas'); c.width=W; c.height=H;
    var x=c.getContext('2d',{willReadFrequently:true});
    x.drawImage(bmp,0,0); bmp.close && bmp.close();
    var img=x.getImageData(0,0,W,H), d=img.data, n=W*H;
    for(var i=0;i<n;i++){
      var p=i*4;
      var r=d[p],g=d[p+1],b=d[p+2];
      var luma=(0.299*r+0.587*g+0.114*b)/255;
      var nf=intens*(1+1.5*(1-luma));
      var ln=gauss(),rn=gauss(),gn=gauss(),bn=gauss();
      d[p]  =r+((1-cr)*ln+cr*rn)*nf*255;
      d[p+1]=g+((1-cr)*ln+cr*gn)*nf*255;
      d[p+2]=b+((1-cr)*ln+cr*bn)*nf*255;
    }
    x.putImageData(img,0,0);
    return canvasToBlob(c);
  }

  // ---------------------------------------------------------------- ops C
  function fft1d(re,im,inv){
    var n=re.length;
    for(var i=1,j=0;i<n;i++){
      var bit=n>>1;
      for(;j&bit;bit>>=1) j^=bit;
      j^=bit;
      if(i<j){
        var tr=re[i];re[i]=re[j];re[j]=tr;
        var ti=im[i];im[i]=im[j];im[j]=ti;
      }
    }
    for(var len=2;len<=n;len<<=1){
      var ang=2*Math.PI/len*(inv?-1:1), wr=Math.cos(ang),wi=Math.sin(ang);
      for(var i2=0;i2<n;i2+=len){
        var cr=1,ci=0;
        for(var k=0;k<len/2;k++){
          var a=i2+k,b=a+len/2;
          var ur=re[a],ui=im[a];
          var vr=re[b]*cr-im[b]*ci, vi=re[b]*ci+im[b]*cr;
          re[a]=ur+vr; im[a]=ui+vi;
          re[b]=ur-vr; im[b]=ui-vi;
          var ncr=cr*wr-ci*wi; ci=cr*wi+ci*wr; cr=ncr;
        }
      }
    }
    if(inv) for(var q=0;q<n;q++){ re[q]/=n; im[q]/=n; }
  }
  function fft2d(re,im,inv){
    var N=re.length, W=Math.round(Math.sqrt(N));
    var tr=new Float64Array(N),ti=new Float64Array(N),y,x;
    for(y=0;y<W;y++){
      for(x=0;x<W;x++){ tr[x]=re[y*W+x]; ti[x]=im[y*W+x]; }
      fft1d(tr,ti,inv);
      for(x=0;x<W;x++){ re[y*W+x]=tr[x]; im[y*W+x]=ti[x]; }
    }
    for(x=0;x<W;x++){
      for(y=0;y<W;y++){ tr[y]=re[y*W+x]; ti[y]=im[y*W+x]; }
      fft1d(tr,ti,inv);
      for(y=0;y<W;y++){ re[y*W+x]=tr[y]; im[y*W+x]=ti[y]; }
    }
  }

  async function frequencyShaping(blob,opts){
    opts=opts||{};
    var strength=opts.strength||0.45, N=opts.fftSize||256;
    var bmp=await createImageBitmap(blob);
    var W=bmp.width,H=bmp.height;

    // downsample for FFT
    var small=document.createElement('canvas'); small.width=small.height=N;
    var sx=small.getContext('2d',{willReadFrequently:true});
    sx.drawImage(bmp,0,0,N,N);
    var sd=sx.getImageData(0,0,N,N).data;
    var re=new Float64Array(N*N), im=new Float64Array(N*N);
    for(var i=0;i<N*N;i++){
      re[i]=0.299*sd[i*4]+0.587*sd[i*4+1]+0.114*sd[i*4+2];
      im[i]=0;
    }
    fft2d(re,im,false);

    var cy=N>>1,cx=N>>1,sectors=5,scales=[],s;
    for(s=0;s<sectors;s++) scales.push(Math.exp((Math.random()-0.5)*2*(1+strength)));
    var rings=4, phase=Math.random()*Math.PI*2, astig=Math.random()*Math.PI;
    for(var y=0;y<N;y++){
      for(var x=0;x<N;x++){
        var idx=y*N+x, dx=x-cx, dy=y-cy;
        var dist=Math.sqrt(dx*dx+dy*dy)/Math.sqrt(cx*cx+cy*cy);
        if(dist<=0.3) continue;
        var ang=Math.atan2(dy,dx);
        var eff=dist*(1+0.25*Math.pow(Math.cos(ang-astig),2));
        var mtf=Math.exp(-Math.pow(eff/0.6,2)*strength*2);
        var si=Math.floor(((ang+Math.PI)/(2*Math.PI))*sectors)%sectors;
        var ring=1+strength*0.8*Math.sin(dist*rings*Math.PI*2+phase);
        var mod=mtf*scales[si]*ring*(1+(Math.random()-0.5)*strength*0.3);
        re[idx]*=mod; im[idx]*=mod;
      }
    }
    fft2d(re,im,true);

    // build delta map at full size
    var amp=document.createElement('canvas'); amp.width=amp.height=N;
    var ax=amp.getContext('2d');
    var oi=ax.createImageData(N,N);
    for(var q=0;q<N*N;q++){
      var v=Math.max(0,Math.min(255,re[q]));
      oi.data[q*4]=v; oi.data[q*4+1]=v; oi.data[q*4+2]=v; oi.data[q*4+3]=255;
    }
    ax.putImageData(oi,0,0);
    var full=document.createElement('canvas'); full.width=W; full.height=H;
    var fx=full.getContext('2d',{willReadFrequently:true});
    fx.drawImage(amp,0,0,W,H);
    var delta=fx.getImageData(0,0,W,H).data;

    var base=document.createElement('canvas'); base.width=W; base.height=H;
    var bx=base.getContext('2d',{willReadFrequently:true});
    bx.drawImage(bmp,0,0); bmp.close && bmp.close();
    var img=bx.getImageData(0,0,W,H), d=img.data;
    // Compute all deltas first, then subtract their mean so the operation is
    // zero-mean. Without this, asymmetric clipping systematically darkens the image.
    var deltas=new Float32Array(W*H), sum=0;
    for(var p=0;p<W*H;p++){
      var dv=(delta[p*4]-d[p*4])*strength*0.8;
      deltas[p]=dv; sum+=dv;
    }
    var mean=sum/(W*H);
    for(var p2=0;p2<W*H;p2++){
      var adj=deltas[p2]-mean;
      var q=p2*4;
      d[q]  =Math.max(0,Math.min(255,d[q]+adj));
      d[q+1]=Math.max(0,Math.min(255,d[q+1]+adj));
      d[q+2]=Math.max(0,Math.min(255,d[q+2]+adj));
    }
    bx.putImageData(img,0,0);
    return canvasToBlob(base);
  }

  // Restore the original average luminance after pixel processing.
  // Processing is zero-mean in theory, but clipping can shift brightness — fix it explicitly.
  async function matchLuminance(processedBlob, referenceBlob){
    var ref=await createImageBitmap(referenceBlob);
    var cur=await createImageBitmap(processedBlob);
    var W=cur.width, H=cur.height;
    function stats(bmp){
      var c=document.createElement('canvas'); c.width=Math.min(bmp.width,256); c.height=Math.min(bmp.height,256);
      var x=c.getContext('2d',{willReadFrequently:true});
      x.drawImage(bmp,0,0,c.width,c.height);
      var d=x.getImageData(0,0,c.width,c.height).data, sum=0, n=d.length/4;
      for(var i=0;i<n;i++) sum+=0.299*d[i*4]+0.587*d[i*4+1]+0.114*d[i*4+2];
      return sum/n;
    }
    var target=stats(ref), actual=stats(cur);
    ref.close && ref.close(); cur.close && cur.close();
    var ratio=actual>1?Math.max(0.5,Math.min(2,target/actual)):1;
    if(Math.abs(ratio-1)<0.01) return processedBlob;

    var outBlob=await createImageBitmap(processedBlob);
    var c=document.createElement('canvas'); c.width=W; c.height=H;
    var x=c.getContext('2d',{willReadFrequently:true});
    x.drawImage(outBlob,0,0); outBlob.close && outBlob.close();
    var img=x.getImageData(0,0,W,H), d=img.data;
    for(var p=0;p<W*H;p++){
      d[p*4]  =Math.max(0,Math.min(255,d[p*4]*ratio));
      d[p*4+1]=Math.max(0,Math.min(255,d[p*4+1]*ratio));
      d[p*4+2]=Math.max(0,Math.min(255,d[p*4+2]*ratio));
    }
    x.putImageData(img,0,0);
    return canvasToBlob(c);
  }

  function canvasToBlob(c){
    return new Promise(function(res){
      c.toBlob(function(b){ res(b); },'image/png');
    });
  }

  async function processFile(blob,opts){
    opts=opts||{};
    var report={meta:[],ops:[]};
    var cur=blob;
    if(opts.strip!==false){
      var st=await stripMetadata(blob);
      report.meta=st.removed;
      cur=st.blob;
      report.type=st.type;
    }
    // Only deterministic, lossless metadata stripping.
    // Pixel-level processing is intentionally NOT applied: canvas round-trips
    // alter colour (ICC/sRGB conversion) and classifier scores are unstable —
    // a "cleaned" image can score higher than the original.
    return {blob:cur,report:report};
  }

  global.MarkProofPixelOps={
    stripMetadata:stripMetadata,
    microResample:microResample,
    cameraNoise:cameraNoise,
    frequencyShaping:frequencyShaping,
    processFile:processFile
  };
})(window);
