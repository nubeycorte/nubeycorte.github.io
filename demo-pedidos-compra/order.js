(function(root){
  'use strict';
  function cents(value){const n=Number(value);return Number.isFinite(n)&&n>=0?Math.round((n+Number.EPSILON)*100):null;}
  function makeOrder(items,quantities,selections,freight){
    const groups={a:{lines:[],subtotal:0,freight:0,total:0},b:{lines:[],subtotal:0,freight:0,total:0}}, issues=[];
    for(const [index,item] of items.entries()){
      const raw=quantities[index]; if(raw===''||raw==null||Number(raw)===0)continue;
      const qty=Number(raw), side=selections[index];
      if(!Number.isFinite(qty)||qty<0||qty>100000||Math.round(qty*1000)/1000!==qty){issues.push(`${item.id||item.name}: cantidad inválida.`);continue;}
      if(item.status==='review'||!['a','b'].includes(side)||!Number.isFinite(item[side])||item[side]<=0){issues.push(`${item.id||item.name}: revisá el producto o elegí un proveedor.`);continue;}
      const unitCents=cents(item[side]), lineCents=Math.round(unitCents*qty);
      if(!Number.isSafeInteger(lineCents)){issues.push(`${item.id||item.name}: importe demasiado grande.`);continue;}
      groups[side].lines.push({id:item.id,name:item.name,unit:item.unit,qty,price:unitCents/100,total:lineCents/100});groups[side].subtotal+=lineCents;
    }
    for(const side of ['a','b']){
      const group=groups[side];if(!group.lines.length)continue;
      const cost=cents(freight[side]);if(cost===null||!Number.isSafeInteger(cost+group.subtotal)){issues.push(`Flete o total inválido del proveedor ${side.toUpperCase()}.`);continue;}
      group.freight=cost/100;group.total=(group.subtotal+cost)/100;group.subtotal/=100;
    }
    return {groups,issues,total:groups.a.total+groups.b.total};
  }
  const api={makeOrder};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.PurchaseOrder=api;
})(typeof window==='undefined'?globalThis:window);
