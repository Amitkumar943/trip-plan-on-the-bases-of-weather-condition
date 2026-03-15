const weatherTypes = [
{icon:"☀️", condition:"Sunny", temp:30},
{icon:"☁️", condition:"Cloudy", temp:27},
{icon:"🌤️", condition:"Pleasant", temp:28},
{icon:"🌧️", condition:"Rain", temp:24},
{icon:"⛈️", condition:"Heavy Rain", temp:22}
];


function addDate(){

const container = document.getElementById("datesContainer");

const input = document.createElement("input");
input.type = "date";
input.className = "date-input";

container.appendChild(input);

}


function addPlace(){

const container = document.getElementById("placesContainer");

const input = document.createElement("input");
input.type = "text";
input.className = "place-input";
input.placeholder = "Enter place name";

container.appendChild(input);

}


document.getElementById("getForecastBtn").addEventListener("click",generateForecast);

function generateForecast(){

const dateInputs = document.querySelectorAll(".date-input");
const placeInputs = document.querySelectorAll(".place-input");

let dates=[];
let places=[];

dateInputs.forEach(d=>{
if(d.value) dates.push(d.value);
});

placeInputs.forEach(p=>{
if(p.value) places.push(p.value);
});

if(dates.length===0 || places.length===0){
alert("Please enter dates and places");
return;
}

createTable(dates,places);

document.getElementById("inputSection").classList.add("hidden");
document.getElementById("resultsSection").classList.remove("hidden");

}


function createTable(dates,places){

const results = document.getElementById("forecastResults");

let table = "<table>";

table += "<tr><th>Place</th>";

dates.forEach(date=>{
table += `<th>${date}</th>`;
});

table += "</tr>";

places.forEach(place=>{

table += `<tr><td><b>${place}</b></td>`;

dates.forEach(()=>{

const weather = weatherTypes[Math.floor(Math.random()*weatherTypes.length)];

table += `
<td>
<div class="weather-card">
<div class="weather-icon">${weather.icon}</div>
<div>${weather.condition}</div>
<div>${weather.temp}°C</div>
</div>
</td>
`;

});

table += "</tr>";

});

table += "</table>";

results.innerHTML = table;

}


document.getElementById("backBtn").addEventListener("click",function(){

document.getElementById("resultsSection").classList.add("hidden");
document.getElementById("inputSection").classList.remove("hidden");

});