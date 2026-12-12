"use strict";

// Декоративная банковская карта. Рисуем только при смене темы и размера.
(() => {
  const canvas = document.querySelector(".flow-art");
  const ctx = canvas?.getContext("2d");
  if (!ctx) return;
  const logo = document.querySelector(".brand img");
  const tau = Math.PI * 2;
  function metal(x, y, w, h, colors) {
    const g = ctx.createLinearGradient(x,y,w,h);
    colors.forEach((c,i) => g.addColorStop(i/(colors.length-1),c));
    return g;
  }
  const brass = ["#94642b","#f2cc82","#fff6ce","#ba873e","#f7d990","#fff1bf","#ad762e"];
  function line(path, paint, width = 1) {
    ctx.strokeStyle = paint;
    ctx.lineWidth = width;
    ctx.stroke(path);
  }
  function plate(gold) {
    ctx.save();
    ctx.translate(gold ? 344 : 323, gold ? 200 : 276);
    ctx.rotate(gold ? .21 : -.245);
    ctx.transform(1,0,.08,.96,0,0);
    ctx.translate(-191,-120);
    const outline = new Path2D();
    outline.roundRect(0,0,382,240,21);
    ctx.shadowColor = "#02102565";
    ctx.shadowBlur = 27 * ctx.getTransform().a;
    ctx.shadowOffsetY = 19 * ctx.getTransform().a;
    ctx.fillStyle = gold ? "#875718" : "#071322";
    ctx.translate(0,4);
    ctx.fill(outline);
    ctx.translate(0,-4);
    ctx.shadowColor = "transparent";
    ctx.clip(outline);
    ctx.fillStyle = metal(0,0,370,215,gold ? brass :
      ["#49607c","#243e5f","#0b1c34","#132a47","#38516c"]);
    ctx.fill(outline);
    // Гильоширная сетка с переменным шагом.
    const foil = metal(60,30,380,200,brass);
    ctx.globalAlpha = gold ? .26 : .74;
    for (let i = 0; i < 89; i++) {
      const t = i/88;
      const p = new Path2D();
      p.moveTo(-20,170+165*t);
      p.bezierCurveTo(180,345-220*t,194,15+410*t,408,120-235*t);
      line(p,gold ? "#885523" : foil,.64);
    }
    ctx.globalAlpha = 1;
    line(outline,metal(0,0,365,220,["#ffffffae","#ffffff28","#f2cc8888"]),2.4);
    if (gold) {
      ctx.fillStyle = "#233048";
      ctx.beginPath();
      ctx.arc(41,38,18,0,tau);
      ctx.fill();
    }
    if (logo.naturalWidth) ctx.drawImage(logo,25,22,32,32);
    ctx.fillStyle = gold ? "#654421" : "#fff1cf";
    ctx.font = '750 23px Nunito, system-ui';
    ctx.fillText("ReCoin",64,46);
    const chip = new Path2D();
    chip.roundRect(28,89,47,36,7);
    ctx.fillStyle = metal(28,89,77,127,brass);
    ctx.fill(chip);
    line(new Path2D("M28 101H41L46 95V89 M28 113H41L46 119V125 M41 101V113 M75 101H62L57 95V89 M75 113H62L57 119V125 M62 101V113 M46 95H57 M46 119H57"),"#795830",.8);
    for(let i=0;i<4;i++){
      const arc = new Path2D();
      arc.arc(82,107,6+i*4,-.65,.65);
      line(arc,"#ffe4a9",1.6);
    }
    ctx.fillStyle = gold ? "#69481e" : "#ffe7b1";
    for(let j=0;j<4;j++) for(let i=0;i<4;i++){
      ctx.beginPath();
      ctx.arc(31+j*63+i*11,189,3.1,0,tau);
      ctx.fill();
    }
    ctx.restore();
  }
  function draw() {
    const {clientWidth:w,clientHeight:h} = canvas;
    if (!w || !h) return;
    const scale = Math.min(3,devicePixelRatio || 1);
    canvas.width = w*scale;
    canvas.height = h*scale;
    const unit = Math.min(canvas.width/716,canvas.height/538);
    ctx.translate(canvas.width/2,canvas.height/2);
    ctx.scale(unit,unit);
    ctx.translate(-325,-245);
    const dark = document.documentElement.dataset.theme === "dark";
    ctx.save();
    ctx.translate(330,245);
    ctx.rotate(-.39);
    for (let i=0;i<4;i++) {
      ctx.beginPath();
      ctx.ellipse(0,0,284+i*24,157+i*23,0,0,tau);
      ctx.strokeStyle = dark ? "#ebca8439" : "#9b702a39";
      ctx.lineWidth = .85;
      ctx.stroke();
    }
    for (let i=0;i<180;i++) {
      ctx.save();
      ctx.scale(356,226);
      ctx.rotate(i*tau/180);
      ctx.fillStyle = dark ? "#efd29779" : "#82561370";
      ctx.fillRect(.98,0,i%5 ? .009 : .025,.003);
      ctx.restore();
    }
    ctx.restore();
    plate(true);
    plate(false);
    const orbit = new Path2D();
    orbit.ellipse(322,243,337,128,-.43,-.46,3.06);
    line(orbit,metal(24,355,610,105,brass),1.9);
    for (const [x,y,r] of [[67,392,7],[585,209,10],[139,85,5]]) {
      const g = ctx.createRadialGradient(x-r*.36,y-r*.46,0,x,y,r);
      ["#fffbe7","#f4cd81","#986320","#e6b96f"].forEach((c,i)=>g.addColorStop(i/3,c));
      ctx.fillStyle=g;
      ctx.beginPath();
      ctx.arc(x,y,r,0,tau);
      ctx.fill();
    }
  }
  new ResizeObserver(draw).observe(canvas);
  new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:["data-theme"]});
  logo.addEventListener("load",draw);
  document.fonts.ready.then(draw);
})();
