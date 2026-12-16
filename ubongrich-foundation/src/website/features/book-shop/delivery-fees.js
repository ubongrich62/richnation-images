// Delivery fee and days for the buyer's address, from Shop settings (the server uses the same rules).
const SH_CTRY={'u s':'united states','u s a':'united states','u k':'united kingdom','ivory coast':'cote d ivoire',holland:'netherlands',deutschland:'germany','republic of ireland':'ireland',ksa:'saudi arabia',ng:'nigeria',nga:'nigeria','federal republic of nigeria':'nigeria',uk:'united kingdom',gb:'united kingdom','great britain':'united kingdom',england:'united kingdom',us:'united states',usa:'united states','united states of america':'united states',america:'united states',gh:'ghana',za:'south africa',ca:'canada',uae:'united arab emirates',ae:'united arab emirates'};
const shNorm=v=>{const k=String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\bstate\b/g,'').replace(/[^a-z ]/g,' ').replace(/\s+/g,' ').trim();return SH_CTRY[k]||k};
// Suggested fees from Uyo, used until the admin saves their own (same table as the server).
const SHIP_DEF=/*SHIPDEF*/{rate:1400,zones:[
{country:'Nigeria',state:'Uyo',fee:2000,minDays:1,maxDays:2},
{country:'Nigeria',state:'Akwa Ibom',fee:2500,minDays:1,maxDays:3},
{country:'Nigeria',state:'Cross River',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Rivers',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Abia',fee:3500,minDays:2,maxDays:3},
{country:'Nigeria',state:'Bayelsa',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Imo',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Ebonyi',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Enugu',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Anambra',fee:4000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Delta',fee:4500,minDays:2,maxDays:4},
{country:'Nigeria',state:'Edo',fee:4500,minDays:2,maxDays:4},
{country:'Nigeria',state:'Lagos',fee:5000,minDays:2,maxDays:3},
{country:'Nigeria',state:'Ogun',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Oyo',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Osun',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Ondo',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Ekiti',fee:5000,minDays:3,maxDays:5},
{country:'Nigeria',state:'FCT, Abuja, Federal Capital Territory',fee:5000,minDays:2,maxDays:4},
{country:'Nigeria',state:'Benue',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kogi',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kwara',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Nasarawa',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Niger',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Plateau',fee:5500,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kaduna',fee:6000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Kano',fee:6000,minDays:3,maxDays:5},
{country:'Nigeria',state:'Adamawa',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Bauchi',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Gombe',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Taraba',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Jigawa',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Katsina',fee:6500,minDays:4,maxDays:6},
{country:'Nigeria',state:'Kebbi',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Sokoto',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Zamfara',fee:6500,minDays:4,maxDays:7},
{country:'Nigeria',state:'Borno',fee:7000,minDays:4,maxDays:7},
{country:'Nigeria',state:'Yobe',fee:7000,minDays:4,maxDays:7},
{country:'Nigeria',state:'',fee:5500,minDays:3,maxDays:6},
{country:'Ghana',usd:35,minDays:5,maxDays:10},
{country:'Benin',usd:35,minDays:5,maxDays:10},
{country:'Togo',usd:35,minDays:5,maxDays:10},
{country:'Cameroon',usd:35,minDays:5,maxDays:10},
{country:'Côte d’Ivoire',usd:38,minDays:5,maxDays:10},
{country:'Senegal',usd:40,minDays:6,maxDays:12},
{country:'Sierra Leone',usd:40,minDays:6,maxDays:12},
{country:'Liberia',usd:40,minDays:6,maxDays:12},
{country:'Gambia',usd:40,minDays:6,maxDays:12},
{country:'South Africa',usd:45,minDays:6,maxDays:12},
{country:'Kenya',usd:45,minDays:6,maxDays:12},
{country:'Rwanda',usd:45,minDays:6,maxDays:12},
{country:'Uganda',usd:45,minDays:6,maxDays:12},
{country:'Tanzania',usd:45,minDays:6,maxDays:12},
{country:'Egypt',usd:45,minDays:6,maxDays:12},
{country:'United Kingdom',usd:45,minDays:5,maxDays:10},
{country:'Ireland',usd:50,minDays:6,maxDays:12},
{country:'Germany',usd:55,minDays:6,maxDays:12},
{country:'France',usd:55,minDays:6,maxDays:12},
{country:'Netherlands',usd:55,minDays:6,maxDays:12},
{country:'Belgium',usd:55,minDays:6,maxDays:12},
{country:'Italy',usd:55,minDays:6,maxDays:12},
{country:'Spain',usd:55,minDays:6,maxDays:12},
{country:'Sweden',usd:60,minDays:6,maxDays:12},
{country:'Norway',usd:60,minDays:6,maxDays:12},
{country:'United States',usd:60,minDays:6,maxDays:12},
{country:'Canada',usd:60,minDays:6,maxDays:12},
{country:'United Arab Emirates',usd:50,minDays:5,maxDays:10},
{country:'Saudi Arabia',usd:50,minDays:5,maxDays:10},
{country:'Qatar',usd:50,minDays:5,maxDays:10},
{country:'China',usd:65,minDays:7,maxDays:14},
{country:'India',usd:65,minDays:7,maxDays:14},
{country:'Australia',usd:70,minDays:8,maxDays:15},
{country:'New Zealand',usd:75,minDays:8,maxDays:15},
{country:'Brazil',usd:75,minDays:8,maxDays:16}],
other:{on:true,usd:80,minDays:10,maxDays:21}}/*SHIPDEF*/;
const shCfg=()=>{const sh=(S.books||{}).shipping;return sh&&(sh.zones||sh.other)?sh:SHIP_DEF};
const shFee=(z,rate)=>{if(z.usd!==''&&z.usd!=null&&isFinite(+z.usd))return Math.max(0,Math.round(+z.usd*(+rate>0?+rate:SHIP_DEF.rate)/100)*100);return z.fee===''||z.fee==null||!isFinite(+z.fee)?null:Math.max(0,+z.fee)};
function shZone(a){const sh=shCfg();if(!sh)return null;const zs=(Array.isArray(sh.zones)?sh.zones:Object.values(sh.zones||{})).filter(z=>z&&z.country),c=shNorm(a.country||'Nigeria'),st=shNorm(a.state),ci=shNorm(a.city),ok=z=>shNorm(z.country)===c,num=(v,d)=>v!==''&&v!=null&&isFinite(+v)?+v:d;
const out=(z,name)=>{const lo=Math.max(0,Math.round(num(z.minDays,3))),hi=Math.max(lo,Math.round(num(z.maxDays,lo)));return{name,fee:shFee(z,sh.rate),minDays:lo,maxDays:hi}};
const nm=z=>String(z.name||[String(z.state||'').split(',')[0].trim(),z.country].filter(Boolean).join(', '));const lz=zs.find(z=>ok(z)&&z.state&&String(z.state).split(',').map(shNorm).filter(Boolean).some(s=>s===st||s===ci));if(lz)return out(lz,nm(lz));const wz=zs.find(z=>ok(z)&&!z.state);if(wz)return out(wz,nm(wz));
if(sh.other&&sh.other.on!==false)return out(sh.other,'Other countries');if(sh.other&&sh.other.on===false&&zs.length)return{none:true};return null}
const shWork=(n)=>{const d=new Date();let k=0;while(k<n){d.setDate(d.getDate()+1);if(d.getDay()%6)k++}return d};
function shTable(cur){const sh=shCfg();if(!sh)return'';const zs=(Array.isArray(sh.zones)?sh.zones:Object.values(sh.zones||{})).filter(z=>z&&z.country),f=z=>{const v=shFee(z,sh.rate);return v==null?'Standard fee':bkM(v,cur)},d=z=>z.minDays==z.maxDays?z.minDays+' days':z.minDays+'&ndash;'+z.maxDays+' days';return '<div class="shtw"><table class="shtab"><tr><th>Place</th><th>Fee</th><th>Working days</th></tr>'+zs.map(z=>'<tr><td>'+bkE(z.state?String(z.state).split(',')[0].trim()+', '+z.country:z.country+(z.country==='Nigeria'?' (other places)':''))+'</td><td>'+f(z)+'</td><td>'+d(z)+'</td></tr>').join('')+(sh.other&&sh.other.on!==false?'<tr><td>All other countries</td><td>'+f(sh.other)+'</td><td>'+d(sh.other)+'</td></tr>':'')+'</table></div>'}
// Suggestions for the delivery address: states and cities. Countries come from the browser's own list.
const SH_PLACES={Nigeria:{'Abia':'Umuahia,Aba,Ohafia,Arochukwu','Adamawa':'Yola,Mubi,Numan,Jimeta','Akwa Ibom':'Uyo,Eket,Ikot Ekpene,Oron,Abak,Ikot Abasi,Itu,Etinan,Ibeno,Ikono,Nsit Ibom,Mkpat Enin,Uruan','Anambra':'Awka,Onitsha,Nnewi,Ekwulobia,Ihiala','Bauchi':'Bauchi,Azare,Misau,Jama\'are','Bayelsa':'Yenagoa,Brass,Ogbia,Sagbama','Benue':'Makurdi,Gboko,Otukpo,Katsina-Ala','Borno':'Maiduguri,Biu,Bama,Monguno','Cross River':'Calabar,Ikom,Ogoja,Ugep,Obudu','Delta':'Asaba,Warri,Sapele,Ughelli,Agbor','Ebonyi':'Abakaliki,Afikpo,Onueke','Edo':'Benin City,Auchi,Ekpoma,Uromi','Ekiti':'Ado-Ekiti,Ikere-Ekiti,Ijero-Ekiti,Ikole','Enugu':'Enugu,Nsukka,Agbani,Udi,Oji River','FCT':'Abuja,Gwagwalada,Kubwa,Kuje,Bwari,Lugbe','Gombe':'Gombe,Kaltungo,Billiri','Imo':'Owerri,Orlu,Okigwe,Oguta','Jigawa':'Dutse,Hadejia,Kazaure,Gumel','Kaduna':'Kaduna,Zaria,Kafanchan,Kagoro','Kano':'Kano,Wudil,Gwarzo,Rano','Katsina':'Katsina,Daura,Funtua,Malumfashi','Kebbi':'Birnin Kebbi,Argungu,Yauri,Zuru','Kogi':'Lokoja,Okene,Idah,Kabba,Anyigba','Kwara':'Ilorin,Offa,Omu-Aran,Jebba','Lagos':'Ikeja,Lekki,Victoria Island,Ikoyi,Surulere,Yaba,Ajah,Ikorodu,Badagry,Epe,Festac,Apapa,Agege,Maryland,Gbagada','Nasarawa':'Lafia,Keffi,Akwanga,Karu','Niger':'Minna,Bida,Kontagora,Suleja','Ogun':'Abeokuta,Ijebu-Ode,Sagamu,Ota,Ilaro','Ondo':'Akure,Ondo,Owo,Ikare','Osun':'Osogbo,Ile-Ife,Ilesa,Ede,Iwo','Oyo':'Ibadan,Ogbomosho,Oyo,Iseyin,Saki','Plateau':'Jos,Bukuru,Pankshin,Shendam','Rivers':'Port Harcourt,Obio-Akpor,Bonny,Eleme,Omoku','Sokoto':'Sokoto,Tambuwal,Wurno','Taraba':'Jalingo,Wukari,Takum,Bali','Yobe':'Damaturu,Potiskum,Gashua,Nguru','Zamfara':'Gusau,Kaura Namoda,Talata Mafara'},
Ghana:{'Greater Accra':'Accra,Tema,Madina,Kasoa','Ashanti':'Kumasi,Obuasi,Ejisu','Western':'Takoradi,Sekondi,Tarkwa','Central':'Cape Coast,Winneba','Eastern':'Koforidua,Nkawkaw','Northern':'Tamale','Volta':'Ho,Hohoe','Bono':'Sunyani'},
'United Kingdom':{'England':'London,Manchester,Birmingham,Leeds,Liverpool,Bristol,Sheffield,Leicester,Nottingham,Coventry,Reading,Milton Keynes,Luton,Southampton','Scotland':'Glasgow,Edinburgh,Aberdeen,Dundee','Wales':'Cardiff,Swansea,Newport','Northern Ireland':'Belfast,Derry'},
'United States':{'Texas':'Houston,Dallas,Austin,San Antonio','New York':'New York City,Brooklyn,Bronx,Buffalo','Georgia':'Atlanta,Savannah','Maryland':'Baltimore,Silver Spring,Bowie','California':'Los Angeles,San Francisco,San Diego,Oakland,Sacramento','Illinois':'Chicago','New Jersey':'Newark,Jersey City','Florida':'Miami,Orlando,Tampa,Jacksonville','Massachusetts':'Boston','Pennsylvania':'Philadelphia,Pittsburgh','Virginia':'Richmond,Alexandria','District of Columbia':'Washington','Minnesota':'Minneapolis','North Carolina':'Charlotte,Raleigh','Ohio':'Columbus,Cleveland','Michigan':'Detroit','Washington':'Seattle','Arizona':'Phoenix','Colorado':'Denver','Nevada':'Las Vegas','Tennessee':'Nashville,Memphis','Indiana':'Indianapolis','Missouri':'St. Louis,Kansas City','Oregon':'Portland','Connecticut':'Hartford','Alabama':'Birmingham','Louisiana':'New Orleans','Oklahoma':'Oklahoma City','Kentucky':'Louisville','South Carolina':'Charleston','Utah':'Salt Lake City','Wisconsin':'Milwaukee','Iowa':'Des Moines','Kansas':'Wichita','Nebraska':'Omaha','Delaware':'Wilmington','Rhode Island':'Providence','New Mexico':'Albuquerque','Arkansas':'Little Rock','Mississippi':'Jackson','Hawaii':'Honolulu','Alaska':'Anchorage','Idaho':'Boise','Maine':'Portland','Montana':'Billings','New Hampshire':'Manchester','North Dakota':'Fargo','South Dakota':'Sioux Falls','Vermont':'Burlington','West Virginia':'Charleston','Wyoming':'Cheyenne'},
Canada:{'Ontario':'Toronto,Ottawa,Mississauga,Brampton,Hamilton,London','Quebec':'Montreal,Quebec City,Laval','British Columbia':'Vancouver,Surrey,Victoria','Alberta':'Calgary,Edmonton','Manitoba':'Winnipeg','Saskatchewan':'Saskatoon,Regina','Nova Scotia':'Halifax','New Brunswick':'Moncton,Saint John','Newfoundland and Labrador':'St. John\'s','Prince Edward Island':'Charlottetown'},
'South Africa':{'Gauteng':'Johannesburg,Pretoria,Soweto','Western Cape':'Cape Town,Stellenbosch','KwaZulu-Natal':'Durban,Pietermaritzburg','Eastern Cape':'Gqeberha,East London'},
'United Arab Emirates':{'Dubai':'Dubai','Abu Dhabi':'Abu Dhabi,Al Ain','Sharjah':'Sharjah'},
Kenya:{'Nairobi':'Nairobi','Mombasa':'Mombasa','Kisumu':'Kisumu','Nakuru':'Nakuru'},
Germany:{'Berlin':'Berlin','Bavaria':'Munich,Nuremberg','Hesse':'Frankfurt','Hamburg':'Hamburg','North Rhine-Westphalia':'Cologne,Düsseldorf,Dortmund,Essen'},
Ireland:{'Dublin':'Dublin','Cork':'Cork','Galway':'Galway','Limerick':'Limerick'},
Australia:{'New South Wales':'Sydney','Victoria':'Melbourne','Queensland':'Brisbane,Gold Coast','Western Australia':'Perth','South Australia':'Adelaide'}};
const SH_ISO='AF AL DZ AD AO AG AR AM AU AT AZ BS BH BD BB BY BE BZ BJ BT BO BA BW BR BN BG BF BI CV KH CM CA CF TD CL CN CO KM CG CD CR CI HR CU CY CZ DK DJ DM DO EC EG SV GQ ER EE SZ ET FJ FI FR GA GM GE DE GH GR GD GT GN GW GY HT HN HK HU IS IN ID IR IQ IE IL IT JM JP JO KZ KE KI KW KG LA LV LB LS LR LY LI LT LU MO MG MW MY MV ML MT MH MR MU MX FM MD MC MN ME MA MZ MM NA NR NP NL NZ NI NE NG KP MK NO OM PK PW PS PA PG PY PE PH PL PT PR QA RO RU RW KN LC VC WS SM ST SA SN RS SC SL SG SK SI SB SO ZA KR SS ES LK SD SR SE CH SY TW TJ TZ TH TL TG TO TT TN TR TM TV UG UA AE GB US UY UZ VU VA VE VN YE ZM ZW'.split(' ');
let SH_CNAMES=null;const shCountries=()=>{if(SH_CNAMES)return SH_CNAMES;try{const dn=new Intl.DisplayNames(['en'],{type:'region'});SH_CNAMES=SH_ISO.map(c=>dn.of(c)).filter(Boolean)}catch(_){SH_CNAMES=['Nigeria','Ghana','United Kingdom','United States','Canada','South Africa','Kenya','Ireland','Germany','France','United Arab Emirates','Australia']}SH_CNAMES=['Nigeria',...SH_CNAMES.filter(x=>x!=='Nigeria').sort()];return SH_CNAMES};
const shPlaceKey=c=>{const n=shNorm(c);return Object.keys(SH_PLACES).find(k=>shNorm(k)===n)};
const shStatesFor=c=>{const k=shPlaceKey(c);return k?Object.keys(SH_PLACES[k]):[]};
const shCitiesFor=(c,s)=>{const k=shPlaceKey(c);if(!k)return[];const P=SH_PLACES[k],sk=Object.keys(P).find(x=>shNorm(x)===shNorm(s)||(k==='Nigeria'&&x==='FCT'&&/abuja|capital/.test(shNorm(s))));return (sk?P[sk]:Object.values(P).join(',')).split(',')};
const shStateOfCity=(c,city)=>{const k=shPlaceKey(c);if(!k)return'';const n=shNorm(city);return Object.keys(SH_PLACES[k]).find(s=>SH_PLACES[k][s].split(',').some(x=>shNorm(x)===n))||''};
function shDatalists(){const c=$('#bkco'),s=$('#bks'),ci=$('#bkc');if(!c||!s||!ci)return;const fill=(id,arr)=>{let d=document.getElementById(id);if(!d){d=document.createElement('datalist');d.id=id;document.body.append(d)}const key=arr.join('|');if(d.dataset.k===key)return;d.dataset.k=key;d.innerHTML=arr.map(x=>'<option value="'+bkE(x)+'">').join('')};
fill('shcl',shCountries());fill('shsl',shStatesFor(c.value||'Nigeria'));fill('shcil',shCitiesFor(c.value||'Nigeria',s.value));c.setAttribute('list','shcl');s.setAttribute('list','shsl');ci.setAttribute('list','shcil')}
