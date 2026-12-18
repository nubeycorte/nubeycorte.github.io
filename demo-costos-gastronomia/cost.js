(function(root){
  'use strict';
  const units={g:['peso',1],kg:['peso',1000],ml:['volumen',1],l:['volumen',1000],u:['unidad',1]};
  function number(value){if(value==null||String(value).trim()==='')return null;const parsed=Number(value);return Number.isFinite(parsed)?parsed:null;}
  function calculate(ingredients,settings){
    const errors=[],lines=[];
    for(const [index,item] of ingredients.entries()){
      const name=String(item.name||'').trim(), bought=number(item.bought), price=number(item.price), used=number(item.used), waste=number(item.waste);
      const buyUnit=units[item.buyUnit],useUnit=units[item.useUnit];
      if(!name||bought===null||bought<=0||price===null||price<0||used===null||used<=0||waste===null||waste<0||waste>=100||!buyUnit||!useUnit||buyUnit[0]!==useUnit[0]){
        errors.push(`Ingrediente ${index+1}: revisá nombre, cantidades, unidades compatibles, precio y merma (menor a 100%).`);lines.push(null);continue;
      }
      const amount=price*(used*useUnit[1])/(bought*buyUnit[1])/(1-waste/100);
      if(!Number.isFinite(amount)){errors.push(`Ingrediente ${index+1}: costo fuera de rango.`);lines.push(null);continue;}
      lines.push(amount);
    }
    if(!ingredients.length)errors.push('Agregá al menos un ingrediente.');
    const portions=number(settings.portions), packaging=number(settings.packaging), batchOther=number(settings.batchOther), sale=number(settings.sale), commission=number(settings.commission), target=number(settings.target);
    if(portions===null||!Number.isSafeInteger(portions)||portions<=0)errors.push('Indicá una cantidad entera de porciones mayor a cero.');
    if(packaging===null||packaging<0||batchOther===null||batchOther<0)errors.push('Los costos adicionales deben ser cero o mayores.');
    if(sale===null||sale<=0)errors.push('El precio de venta debe ser mayor a cero.');
    if(commission===null||commission<0||commission>=100)errors.push('La comisión debe estar entre 0% y menos de 100%.');
    if(target===null||target<0||target>=100)errors.push('El margen objetivo debe estar entre 0% y menos de 100%.');
    if(commission!==null&&target!==null&&commission+target>=100)errors.push('Comisión y margen objetivo deben sumar menos del 100%.');
    if(errors.length)return {errors,lines};
    const ingredientsTotal=lines.reduce((a,b)=>a+b,0),food=ingredientsTotal/portions;
    const other=packaging+batchOther/portions,base=food+other,fee=sale*commission/100,contribution=sale-base-fee;
    const margin=contribution/sale*100,foodPercent=food/sale*100;
    const breakEven=Math.ceil(base/(1-commission/100)*100-1e-8)/100;
    const suggested=Math.ceil(base/(1-(commission+target)/100)*100-1e-8)/100;
    if(![ingredientsTotal,food,other,base,fee,contribution,margin,foodPercent,breakEven,suggested].every(Number.isFinite))return {errors:['Los importes superan el rango de cálculo.'],lines};
    return {errors,lines,ingredientsTotal,food,other,base,fee,contribution,margin,foodPercent,breakEven,suggested};
  }
  const api={calculate};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PlateCost=api;
})(typeof window==='undefined'?globalThis:window);
