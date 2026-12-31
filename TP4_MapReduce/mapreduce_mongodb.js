// Les fonctions passées à mapReduce doivent être des "function" : une fonction fléchée n'est pas appelée.
// Usage : mongosh lesfilms mapreduce_mongodb.js   (collection films du TP1, avec les notes)
const mr = (map, reduce, o = {}) => db.films.mapReduce(map, reduce, { out: { inline: 1 }, ...o }).results;
const somme = function (k, v) { return Array.sum(v); };
// moyenne : on cumule {s, n} puis on divise dans finalize
const cumul = function (k, v) { return v.reduce((a, b) => ({ s: a.s + b.s, n: a.n + b.n }), { s: 0, n: 0 }); };
const diviser = function (k, v) { return v.s / v.n; };
const tri = r => r.sort((a, b) => b.value - a.value);
const bref = (n, r, k = 5) => print("Q" + n, "(" + r.length + " clés)", EJSON.stringify(r.slice(0, k)));

bref(1, mr(function () { emit("total", 1); }, somme));
bref(2, tri(mr(function () { emit(this.genre, 1); }, somme)));
bref(3, tri(mr(function () { emit(this.director.first_name + " " + this.director.last_name, 1); }, somme)));
const act = mr(function () { this.actors.forEach(a => emit(a.first_name + " " + a.last_name, 1)); }, somme);
print("Q4", act.length, "acteurs uniques");
bref(5, mr(function () { emit(this.year, 1); }, somme).sort((a, b) => a._id - b._id));
const notes = cle => `function () { const c = ${cle}; this.grades.forEach(g => emit(c, { s: g.note, n: 1 })); }`;
const moy = cle => tri(mr(notes(cle), cumul, { finalize: diviser }));
const DIR = 'this.director.first_name + " " + this.director.last_name';
bref(6, moy("this._id + ' ' + this.title"));
bref(7, moy("this.genre"));
bref(8, moy(DIR));
const max = mr(function () { emit("max", { titres: [this.title], note: Math.max(...this.grades.map(g => g.note)) }); },
  function (k, v) { const m = Math.max(...v.map(x => x.note)); return { note: m, titres: [].concat(...v.filter(x => x.note === m).map(x => x.titres)) }; });
print("Q9", EJSON.stringify(max));
bref(10, mr(function () { emit("notes > 70", this.grades.filter(g => g.note > 70).length); }, somme));
const parGenre = mr(function () { emit(this.genre, { a: this.actors.map(x => x.first_name + " " + x.last_name) }); },
  function (k, v) { return { a: [...new Set([].concat(...v.map(x => x.a)))] }; }, { finalize: function (k, v) { return [...new Set(v.a)].sort(); } });
print("Q11", EJSON.stringify(parGenre.map(x => [x._id, x.value.length]).sort((a, b) => b[1] - a[1]).slice(0, 5)), "ex. Western :", EJSON.stringify(parGenre.find(x => x._id === "Western").value.slice(0, 4)));
bref(12, tri(act));
const maj = mr(function () {
  const c = {}; this.grades.forEach(g => c[g.grade] = (c[g.grade] || 0) + 1);
  const m = Math.max(...Object.values(c));
  emit(Object.keys(c).filter(k => c[k] === m).sort()[0], { n: 1, t: [this.title] }); // égalité : meilleure lettre
}, function (k, v) { return { n: Array.sum(v.map(x => x.n)), t: [].concat(...v.map(x => x.t)) }; });
print("Q13", EJSON.stringify(maj.sort((a, b) => a._id < b._id ? -1 : 1).map(x => [x._id, x.value.n])));
const an = moy("this.year").sort((a, b) => a._id - b._id); bref(14, an);
const r8 = moy(DIR); print("Q15 seuil 80 :", EJSON.stringify(r8.filter(x => x.value > 80)), "| maximum :", EJSON.stringify(r8[0]));

// contrôles par agrégation
const ag = p => db.films.aggregate(p).toArray();
print("contrôle Q2", EJSON.stringify(ag([{ $group: { _id: "$genre", n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 2 }])));
print("contrôle Q7", EJSON.stringify(ag([{ $unwind: "$grades" }, { $group: { _id: "$genre", m: { $avg: "$grades.note" } } }, { $sort: { m: -1 } }, { $limit: 2 }])));
print("contrôle Q8", EJSON.stringify(ag([{ $unwind: "$grades" }, { $group: { _id: { $concat: ["$director.first_name", " ", "$director.last_name"] }, m: { $avg: "$grades.note" } } }, { $sort: { m: -1 } }, { $limit: 2 }])));
print("contrôle Q10", ag([{ $unwind: "$grades" }, { $match: { "grades.note": { $gt: 70 } } }, { $count: "n" }])[0].n);
print("naïf : moyenne de moyennes, Drame :", EJSON.stringify(ag([{ $match: { genre: "Drame" } }, { $project: { m: { $avg: "$grades.note" } } }, { $group: { _id: 1, m: { $avg: "$m" } } }])));
