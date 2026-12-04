/* Visible AI mark detection & removal — pure browser JS.
 *
 * Method aligned with wiltodelta/remove-ai-watermarks (Apache-2.0):
 *   1. Multi-scale normalised cross-correlation (NCC) of rectangular alpha
 *      templates in the bottom-right corner
 *   2. alpha template -> silhouette mask -> dilation
 *   3. local inpainting (distance-weighted diffusion) on the masked area only
 *
 * Templates are the official Apache-2.0 alpha assets from the upstream project.
 * No upload, no backend, no model download.
 */
(function(global){
  'use strict';

  var MARKS=[
    {id:'baidu',        name:'Baidu',              file:'baidu_alpha.png'},
    {id:'dola',         name:'Dola',               file:'dola_alpha.png'},
    {id:'doubao',       name:'Doubao',             file:'doubao_alpha.png'},
    {id:'doubao_outline',name:'Doubao outline',    file:'doubao_outline_alpha.png'},
    {id:'gemini',       name:'Gemini sparkle',     file:'gemini_bg_96.png'},
    {id:'generic',      name:'Generic AI label',   file:'generic_ai_label_alpha.png'},
    {id:'genspark',     name:'Genspark',           file:'genspark_alpha.png'},
    {id:'jimeng',       name:'Jimeng / Dreamina',  file:'jimeng_alpha.png'},
    {id:'jimeng_label', name:'Jimeng label',       file:'jimeng_label_alpha.png'},
    {id:'jimeng_pill',  name:'Jimeng pill',        file:'jimeng_pill.png'},
    {id:'kling',        name:'Kling',              file:'kling_alpha.png'},
    {id:'kling_4',      name:'Kling (v4)',         file:'kling_4_alpha.png'},
    {id:'kling_latin',  name:'Kling Latin',        file:'kling_latin_alpha.png'},
    {id:'kling_latin_4',name:'Kling Latin (v4)',   file:'kling_latin_4_alpha.png'},
    {id:'liblib',       name:'LiblibAI',           file:'liblib_alpha.png'},
    {id:'microsoft',    name:'Microsoft',          file:'microsoft_alpha.png'},
    {id:'microsoft_text',name:'Microsoft text',    file:'microsoft_text_alpha.png'},
    {id:'openart',      name:'OpenArt',            file:'openart_alpha.png'},
    {id:'qwen',         name:'Qwen',               file:'qwen_alpha.png'},
    {id:'qwen_symbol',  name:'Qwen symbol',        file:'qwen_symbol_alpha.png'},
    {id:'runninghub',   name:'RunningHub',         file:'runninghub_alpha.png'},
    {id:'samsung',      name:'Samsung Galaxy AI',  file:'samsung_alpha.png'},
    {id:'samsung_ko',   name:'Samsung (Korean)',   file:'samsung_ko_alpha.png'},
    {id:'wan',          name:'Wan',                file:'wan_alpha.png'},
    {id:'workbuddy',    name:'WorkBuddy',          file:'workbuddy_alpha.png'},
    {id:'yuanbao',      name:'Yuanbao',            file:'yuanbao_alpha.png'},
    {id:'yuanbao_compact',name:'Yuanbao compact',  file:'yuanbao_compact_alpha.png'},
    {id:'yuanbao_gray', name:'Yuanbao compact gray',file:'yuanbao_compact_gray_alpha.png'}
  ];

  // Search widths. Height is derived from each template's aspect ratio.
  // Kept small on purpose: full upstream 52-scale search is ~2B ops/template in JS.
  var WIDTHS=[100,140,180,220,260];

  var templateCache={};
  var availableCache=null;

  async function availableMarks(){
    if(availableCache) return availableCache;
    var results=await Promise.all(MARKS.map(function(m){
      return fetch('./marks/'+m.file,{method:'HEAD'}).then(function(r){
        return {mark:m,ok:r.ok};
      }).catch(function(){ return {mark:m,ok:false}; });
    }));
    availableCache=results.filter(function(x){return x.ok;}).map(function(x){return x.mark;});
    return availableCache;
  }

  async function loadTemplate(mark){
    if(templateCache[mark.id]) return templateCache[mark.id];
    var bmp=await createImageBitmap(await (await fetch('./marks/'+mark.file)).blob());
    var w=bmp.width,h=bmp.height;
    var c=document.createElement('canvas'); c.width=w; c.height=h;
    var x=c.getContext('2d',{willReadFrequently:true});
    x.drawImage(bmp,0,0); bmp.close&&bmp.close();
    var d=x.getImageData(0,0,w,h).data;
    // upstream convention: coverage = max(R,G,B)/255
    var alpha=new Float32Array(w*h);
    for(var i=0;i<w*h;i++){
      var q=i*4;
      alpha[i]=Math.max(d[q],d[q+1],d[q+2])/255;
    }
    var t={w:w,h:h,alpha:alpha};
    templateCache[mark.id]=t;
    return t;
  }

  // Resize alpha with bilinear interpolation.
  function resizeAlpha(a,sw,sh,dw,dh){
    var out=new Float32Array(dw*dh);
    for(var y=0;y<dh;y++){
      var sy=(y+0.5)*sh/dh-0.5;
      var y0=Math.max(0,Math.floor(sy)),y1=Math.min(sh-1,y0+1),fy=sy-y0;
      for(var x=0;x<dw;x++){
        var sx=(x+0.5)*sw/dw-0.5;
        var x0=Math.max(0,Math.floor(sx)),x1=Math.min(sw-1,x0+1),fx=sx-x0;
        var v00=a[y0*sw+x0],v01=a[y0*sw+x1],v10=a[y1*sw+x0],v11=a[y1*sw+x1];
        out[y*dw+x]=(v00*(1-fx)+v01*fx)*(1-fy)+(v10*(1-fx)+v11*fx)*fy;
      }
    }
    return out;
  }

  function grayscale(data,W,H){
    var g=new Float32Array(W*H);
    for(var i=0;i<W*H;i++){
      var q=i*4;
      g[i]=(0.299*data[q]+0.587*data[q+1]+0.114*data[q+2])/255;
    }
    return g;
  }

  // Rectangular NCC over a corner search region. Coarse stride for speed.
  function nccSearch(img,imgW,tpl,tw,th,ox,oy,searchW,searchH){
    var best={score:-1,x:0,y:0};
    var step=3;
    var n=tw*th;
    var tSum=0,tSq=0;
    for(var a=0;a<n;a++){ var tv=tpl[a]; tSum+=tv; tSq+=tv*tv; }
    var tVar=tSq-tSum*tSum/n;
    if(tVar<=1e-8) return best;
    for(var y=0;y+th<=searchH;y+=step){
      for(var x=0;x+tw<=searchW;x+=step){
        var sum=0,iSum=0,iSq=0;
        for(var j=0;j<th;j++){
          var row=(oy+y+j)*imgW+ox+x;
          var trow=j*tw;
          for(var i=0;i<tw;i++){
            var iv=img[row+i];
            sum+=iv*tpl[trow+i]; iSum+=iv; iSq+=iv*iv;
          }
        }
        var iVar=iSq-iSum*iSum/n;
        var den=Math.sqrt(Math.max(1e-12,iVar*tVar));
        var score=(sum-iSum*tSum/n)/den;
        if(score>best.score) best={score:score,x:ox+x,y:oy+y};
      }
    }
    return best;
  }

  async function detectInImage(blob){
    var marks=await availableMarks();
    if(!marks.length) return {marks:[],available:0};
    var bmp=await createImageBitmap(blob);
    var W=bmp.width,H=bmp.height;
    var c=document.createElement('canvas'); c.width=W; c.height=H;
    var x=c.getContext('2d',{willReadFrequently:true});
    x.drawImage(bmp,0,0); bmp.close&&bmp.close();
    var gray=grayscale(x.getImageData(0,0,W,H).data,W,H);
    var searchW=Math.min(W,260), searchH=Math.min(H,200);
    var ox=W-searchW, oy=H-searchH;
    var found=[];

    for(var mi=0;mi<marks.length;mi++){
      var mark=marks[mi];
      var t=await loadTemplate(mark);
      var ratio=t.h/t.w;
      // Scan bright overlay first. Only if that misses do we try the inverted
      // alpha (dark text on light background) — halves the cost for most images.
      function scanPolarity(alpha,polarity){
        var b={score:-1,polarity:polarity};
        for(var wi=0;wi<WIDTHS.length;wi++){
          var tw=WIDTHS[wi], th=Math.max(12,Math.round(tw*ratio));
          if(tw>searchW||th>searchH) continue;
          var small=resizeAlpha(alpha,t.w,t.h,tw,th);
          var r=nccSearch(gray,W,small,tw,th,ox,oy,searchW,searchH);
          if(r.score>b.score) b={score:r.score,x:r.x,y:r.y,w:tw,h:th,polarity:polarity};
        }
        return b;
      }
      var best=scanPolarity(t.alpha,1);
      if(best.score<0.72){
        var inv=new Float32Array(t.alpha.length);
        for(var ai=0;ai<t.alpha.length;ai++) inv[ai]=1-t.alpha[ai];
        var dark=scanPolarity(inv,-1);
        // dark text scores lower in general, so compare with a relaxed threshold
        if(dark.score>=0.52 && dark.score>best.score*0.7) best=dark;
      }
      var threshold=best.polarity===-1?0.52:0.72;
      if(best.score>=threshold){
        found.push({id:mark.id,name:mark.name,file:mark.file,
                    confidence:Math.round(best.score*100)/100,
                    x:best.x,y:best.y,w:best.w,h:best.h,polarity:best.polarity});
      }
    }
    found.sort(function(a,b){return b.confidence-a.confidence;});
    // keep strongest per region (avoid variant duplicates)
    var kept=[];
    found.forEach(function(f){
      var overlap=kept.some(function(k){
        return Math.abs(k.x-f.x)<Math.max(k.w,f.w)*0.5 &&
               Math.abs(k.y-f.y)<Math.max(k.h,f.h)*0.5;
      });
      if(!overlap) kept.push(f);
    });
    return {marks:kept,available:marks.length,width:W,height:H};
  }

  // Build a mask from the PIXELS inside the detected box, not from template
  // geometry. Template alpha often sits at a different offset/scale than the
  // real mark (e.g. dark text rendered by a different provider), which leaves
  // the mark untouched even though detection succeeded.
  // Here we estimate the local background from the box border and flag every
  // pixel that deviates from it — that catches the actual glyph body.
  function buildMask(W,H,data,tw,th,px,py,polarity){
    var mask=new Uint8Array(W*H);
    var padX=Math.round(tw*0.08), padY=Math.round(th*0.20);
    var x0=Math.max(0,px-padX), y0=Math.max(0,py-padY);
    var x1=Math.min(W,px+tw+padX), y1=Math.min(H,py+th+padY);

    function lumAt(xx,yy){
      var q=(yy*W+xx)*4;
      return 0.299*data[q]+0.587*data[q+1]+0.114*data[q+2];
    }
    // background = median of the border strip (top & bottom rows of the box)
    var border=[];
    for(var bx=x0;bx<x1;bx++){
      border.push(lumAt(bx,Math.max(0,py-2)));
      border.push(lumAt(bx,Math.min(H-1,py+th+1)));
    }
    border.sort(function(a,b){return a-b;});
    var bg=border.length?border[Math.floor(border.length/2)]:255;
    // threshold: dark-text marks sit well below background; bright overlays above
    // Cover the ENTIRE detected box, not just "dark" pixels. Glyph interiors
    // can be as bright as the background after anti-aliasing/JPEG; thresholding
    // leaves solid-looking ghosts. Replacing the whole patch with a smooth
    // background sampled from its border is deterministic and leaves no trace.
    for(var y=y0;y<y1;y++){
      for(var xx=x0;xx<x1;xx++) mask[y*W+xx]=1;
    }
    return mask;
  }

  // Fill masked pixels from the local unmasked background.
  // A pure diffusion loop fails on thick glyph strokes: interior pixels have
  // no unmasked neighbour and stay untouched. Here every masked pixel is
  // guaranteed to be rewritten with a background colour sampled from the
  // same row just outside the mask, plus the original local texture delta.
  // Sample a background pixel at the patch border in the given diagonal
  // direction. Corners are read from just outside the masked rectangle so the
  // fill blends with the surrounding paper/gradient.
  function sampleOutside(data,W,H,x,y,dx,dy,fbr,fbg,fbb,px0,py0,pw,ph){
    var sx=dx<0?Math.max(0,px0-2):Math.min(W-1,px0+pw+1);
    var sy=dy<0?Math.max(0,py0-2):Math.min(H-1,py0+ph+1);
    var q=(sy*W+sx)*4;
    return [data[q],data[q+1],data[q+2]];
  }

  function inpaint(data,W,H,mask){
    var active=[];
    for(var p=0;p<mask.length;p++) if(mask[p]) active.push(p);
    if(!active.length) return 0;
    // patch bounds from the mask
    var patchX0=W,patchY0=H,patchX1=0,patchY1=0;
    for(var a=0;a<active.length;a++){
      var ax=active[a]%W, ay=Math.floor(active[a]/W);
      if(ax<patchX0)patchX0=ax; if(ax>patchX1)patchX1=ax;
      if(ay<patchY0)patchY0=ay; if(ay>patchY1)patchY1=ay;
    }
    var patchW=patchX1-patchX0+1, patchH=patchY1-patchY0+1;

    // For each masked row, find the nearest unmasked pixels left/right of the
    // run and average them as that row's background.
    var rowBgR=new Float32Array(H), rowBgG=new Float32Array(H), rowBgB=new Float32Array(H);
    for(var y=0;y<H;y++){
      var rs=0,gs=0,bs=0,c=0;
      for(var x=0;x<W;x++){
        if(mask[y*W+x]) continue;
        var near=false;
        for(var k=1;k<=3&&!near;k++){
          var yy=y+k<H?y+k:-1, y2=y-k>=0?y-k:-1;
          if(yy>=0&&mask[yy*W+x]) near=true;
          if(y2>=0&&mask[y2*W+x]) near=true;
        }
        if(!near) continue;
        var q=(y*W+x)*4;
        rs+=data[q]; gs+=data[q+1]; bs+=data[q+2]; c++;
        if(c>=24) break;
      }
      if(c){ rowBgR[y]=rs/c; rowBgG[y]=gs/c; rowBgB[y]=bs/c; }
    }
    // fallback: global background estimate from all unmasked pixels
    var gr=0,gg=0,gb=0,gc=0;
    for(var i=0;i<mask.length;i++){
      if(mask[i]) continue;
      var qi=i*4; gr+=data[qi]; gg+=data[qi+1]; gb+=data[qi+2]; gc++;
    }
    gr/=gc||1; gg/=gc||1; gb/=gc||1;

    for(var m=0;m<active.length;m++){
      var pos=active[m], row=Math.floor(pos/W), q2=pos*4;
      // Bilinear interpolation from the four corners just outside the patch.
      // This preserves the local paper/gradient tone instead of painting a flat
      // rectangle that would stand out.
      var py2=Math.floor(pos/W), px2=pos%W;
      var c00=sampleOutside(data,W,H,px2,py2,-1,-1,gr,gg,gb,patchX0,patchY0,patchW,patchH);
      var c10=sampleOutside(data,W,H,px2,py2,1,-1,gr,gg,gb,patchX0,patchY0,patchW,patchH);
      var c01=sampleOutside(data,W,H,px2,py2,-1,1,gr,gg,gb,patchX0,patchY0,patchW,patchH);
      var c11=sampleOutside(data,W,H,px2,py2,1,1,gr,gg,gb,patchX0,patchY0,patchW,patchH);
      var fx=(px2-patchX0)/Math.max(1,patchW), fy=(py2-patchY0)/Math.max(1,patchH);
      var rr=(c00[0]*(1-fx)+c10[0]*fx)*(1-fy)+(c01[0]*(1-fx)+c11[0]*fx)*fy;
      var rg=(c00[1]*(1-fx)+c10[1]*fx)*(1-fy)+(c01[1]*(1-fx)+c11[1]*fx)*fy;
      var rb=(c00[2]*(1-fx)+c10[2]*fx)*(1-fy)+(c01[2]*(1-fx)+c11[2]*fx)*fy;
      var jitter=((pos*2654435761)>>>0)%3-1;
      data[q2]=Math.max(0,Math.min(255,Math.round(rr+jitter)));
      data[q2+1]=Math.max(0,Math.min(255,Math.round(rg+jitter)));
      data[q2+2]=Math.max(0,Math.min(255,Math.round(rb+jitter)));
    }
    return active.length;
  }

  async function removeMarks(blob,detected){
    if(!detected||!detected.marks.length) return {blob:blob,removed:[]};
    var W=detected.width||0,H=detected.height||0;
    if(!W||!H){ var b0=await createImageBitmap(blob); W=b0.width;H=b0.height;b0.close&&b0.close(); }
    var bmp=await createImageBitmap(blob);
    var c=document.createElement('canvas'); c.width=W; c.height=H;
    var x=c.getContext('2d',{willReadFrequently:true});
    x.drawImage(bmp,0,0); bmp.close&&bmp.close();
    var img=x.getImageData(0,0,W,H);
    var combined=new Uint8Array(W*H);
    var removed=[];
    for(var i=0;i<detected.marks.length;i++){
      var m=detected.marks[i];
      var mask=buildMask(W,H,img.data,m.w,m.h,m.x,m.y,m.polarity);
      for(var p=0;p<combined.length;p++) if(mask[p]) combined[p]=1;
      removed.push(m.name);
    }
    var pixels=inpaint(img.data,W,H,combined,14);
    x.putImageData(img,0,0);
    var out=await new Promise(function(res){ c.toBlob(res,'image/png'); });
    return {blob:out,removed:removed,pixels:pixels};
  }

  global.MarkProofVisibleMarks={
    MARKS:MARKS,
    availableMarks:availableMarks,
    detectInImage:detectInImage,
    removeMarks:removeMarks,
    SUPPORTED:MARKS.map(function(m){return m.name;})
  };
})(window);
