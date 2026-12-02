/* Maple City economy engine. Pure functions, no DOM, so the game and the test simulator share it. */
(function(root){
"use strict";

const BUSINESSES = {
  bakery:  {name:'Bakery',      kind:'goods',    keeps:false,
            A:{id:'cookies',  one:'box of cookies', many:'boxes of cookies', short:'cookies'},
            B:{id:'cupcakes', one:'cupcake',        many:'cupcakes',         short:'cupcakes'}},
  farm:    {name:'Farm Stand',  kind:'goods',    keeps:false,
            A:{id:'veggies',  one:'veggie basket',  many:'veggie baskets',   short:'veggies'},
            B:{id:'flowers',  one:'flower bunch',   many:'flower bunches',   short:'flowers'}},
  groomer: {name:'Pet Groomer', kind:'services', keeps:true,
            A:{id:'bath',     one:'dog bath',       many:'dog baths',        short:'baths'},
            B:{id:'trim',     one:'nail trim',      many:'nail trims',       short:'nail trims'}},
  bike:    {name:'Bike Repair', kind:'services', keeps:true,
            A:{id:'tire',     one:'tire fix',       many:'tire fixes',       short:'tire fixes'},
            B:{id:'tuneup',   one:'tune-up',        many:'tune-ups',         short:'tune-ups'}}
};

const GOALS = {
  scooter:   {name:'scooter',   cost:50},
  guitar:    {name:'guitar',    cost:90},
  telescope: {name:'telescope', cost:160}
};

const COST = {basic:2, premium:3};       // per item, paid at the warehouse
const PRICE_MIN = 1, PRICE_MAX = 9, MAX_BUY = 30;
const START_CASH = 24;
const CAP_ALONE = 14, CAP_HELPER = 26, HELPER_WAGE = 6;
const SIGN = {cost:8, visitors:3};
const WINDOW = {cost:12, pay:1};         // nicer window display: everyone will pay $1 more
const DOOR_FIX = 5, DOOR_MISS = 3;
const PERMIT = 4, PERMIT_LATE = 6;
const DEAL = {min:12, back:4};           // Day 5: buy 12 or more items, get $4 back
const LOAN = 8, LOW_CASH = 4;
const BANK_BONUS_EVERY = 20;             // $1 bonus per $20 saved, each night

/* Customer types. pay = the most they will pay for basic quality.
   Fancy shoppers pay much more for premium; bargain hunters care only about price. */
const TYPES = {
  bargain: {pay:3, premium:0},
  regular: {pay:5, premium:1},
  fancy:   {pay:6, premium:3},
};
/* The cast. Same people for every student. Names are used in bubbles and for "regulars". */
const CAST = ['maya','leo','walt','rosa','sam','june','omar','grace','theo','nana','ben','ivy'];

/* Days: visitors are a fixed list (same for everyone). want: 'A','B' or 'any'. */
const EVENTS = {
  1:{key:'opening',  visitors:9,  shift:0,  title:'Opening Day'},
  2:{key:'normal',   visitors:11, shift:0,  title:'A Normal Day'},
  3:{key:'noschool', visitors:20, shift:1,  title:'No School Today!'},
  4:{key:'rain',     visitors:6,  shift:0,  title:'Rainy Day'},
  5:{key:'deal',     visitors:12, shift:0,  title:'Deal Day'},
  6:{key:'rival',    visitors:12, shift:-1, title:'A New Shop Opens'},
  7:{key:'festival', visitors:26, shift:1,  title:'City Festival'}
};

/* Deterministic visitor list generator (small LCG so it is identical everywhere). */
function rng(seed){ let s = seed >>> 0; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }
function visitorsFor(day, extra){
  const ev = EVENTS[day], r = rng(1000 + day*77), out = [];
  const n = ev.visitors + (extra||0);
  for (let i = 0; i < n; i++){
    const x = r();
    const type = x < 0.3 ? 'bargain' : (x < 0.78 ? 'regular' : 'fancy');
    const y = r();
    const want = day < 3 ? 'A' : (y < 0.35 ? 'A' : (y < 0.6 ? 'B' : 'any'));
    const who = CAST[Math.floor(r()*CAST.length)];
    out.push({who, type, want});
  }
  return out;
}

/* Willingness to pay for one product given quality and the day's mood. */
function maxPay(v, quality, day, st){
  const t = TYPES[v.type];
  return t.pay + (quality==='premium' ? t.premium : 0) + EVENTS[day].shift + (st.window ? WINDOW.pay : 0);
}

/* Run one shop day.
   plan = {A:{buy, price, quality}, B:{buy, price, quality}}   (B ignored before day 3)
   st   = persistent state: {cash, carryA, carryB, sign, window, helper, doorBroken}
   Returns outcome per visitor in order: buy / pricey / soldout / line / closed(door) */
function runDay(day, plan, st){
  const extra = (st.sign ? SIGN.visitors : 0);
  const vis = visitorsFor(day, extra);
  const hasB = day >= 3;
  const stock = {A: plan.A.buy + (st.carryA||0), B: hasB ? plan.B.buy + (st.carryB||0) : 0};
  const cap = st.helper ? CAP_HELPER : CAP_ALONE;
  let served = 0;
  const res = [];
  vis.forEach((v, i) => {
    if (st.doorBroken && i < DOOR_MISS){ res.push({...v, out:'door'}); return; }
    if (served >= cap){ res.push({...v, out:'line'}); return; }
    const options = (v.want==='any' ? ['A','B'] : [v.want]).filter(k => k==='A' || hasB);
    // what this person would happily buy, cheapest first
    const ok = options.filter(k => plan[k].price <= maxPay(v, plan[k].quality, day, st))
                      .sort((a,b) => plan[a].price - plan[b].price);
    if (!ok.length){ res.push({...v, out:'pricey', item: options[0]}); return; }
    const inStock = ok.filter(k => stock[k] > 0);
    if (!inStock.length){ res.push({...v, out:'soldout', item: ok[0]}); return; }
    const k = inStock[0]; stock[k]--; served++;
    res.push({...v, out:'buy', item:k, paid:plan[k].price});
  });
  const sold = {A: res.filter(r=>r.out==='buy'&&r.item==='A').length, B: res.filter(r=>r.out==='buy'&&r.item==='B').length};
  const income = res.filter(r=>r.out==='buy').reduce((a,r)=>a+r.paid,0);
  const left = {A: stock.A, B: stock.B};
  const counts = {};
  res.forEach(r => counts[r.out] = (counts[r.out]||0)+1);
  const happy = (counts.buy||0) / res.length;
  const stars = happy >= 0.8 ? 3 : (happy >= 0.55 ? 2 : 1);
  return {visitors:res, sold, income, left, counts, stars};
}

function supplyCost(day, plan){
  const hasB = day >= 3;
  let c = plan.A.buy * COST[plan.A.quality] + (hasB ? plan.B.buy * COST[plan.B.quality] : 0);
  const n = plan.A.buy + (hasB ? plan.B.buy : 0);
  const deal = (day === 5 && n >= DEAL.min) ? DEAL.back : 0;
  return {cost: c - deal, deal};
}

root.Econ = {BUSINESSES, GOALS, COST, PRICE_MIN, PRICE_MAX, MAX_BUY, START_CASH, CAP_ALONE, CAP_HELPER, HELPER_WAGE,
  SIGN, WINDOW, DOOR_FIX, DOOR_MISS, PERMIT, PERMIT_LATE, DEAL, LOAN, LOW_CASH, BANK_BONUS_EVERY, TYPES, CAST, EVENTS,
  visitorsFor, maxPay, runDay, supplyCost};
})(typeof window !== 'undefined' ? window : globalThis);
