// Usage : mongosh sample_mflix sample_mflix.js   (à lancer après mongorestore ; les questions 11 à 14 modifient la base)
const m = db.movies, p = (n, v) => print("\nQ" + n + "\n" + EJSON.stringify(v, null, 1));
const tete = c => c.toArray().slice(0, 5);
p(1, m.find({ year: { $gte: 2015 } }, { title: 1, year: 1 }).limit(5).toArray());
p(2, { total: m.countDocuments({ genres: "Comedy" }), ex: m.find({ genres: "Comedy" }, { title: 1 }).limit(5).toArray() });
p(3, { total: m.countDocuments({ year: { $gte: 2000, $lte: 2005 } }), ex: m.find({ year: { $gte: 2000, $lte: 2005 } }, { title: 1, year: 1 }).limit(5).toArray() });
p(4, { total: m.countDocuments({ genres: { $all: ["Drama", "Romance"] } }), ex: m.find({ genres: { $all: ["Drama", "Romance"] } }, { title: 1, genres: 1 }).limit(5).toArray() });
p(5, { total: m.countDocuments({ rated: { $exists: false } }), ex: m.find({ rated: { $exists: false } }, { title: 1 }).limit(5).toArray() });
p(6, tete(m.aggregate([{ $group: { _id: "$year", total: { $sum: 1 } } }, { $sort: { _id: 1 } }])));
p(7, tete(m.aggregate([{ $unwind: "$genres" }, { $group: { _id: "$genres", moyenne: { $avg: "$imdb.rating" } } }, { $sort: { moyenne: -1 } }])));
p(8, tete(m.aggregate([{ $unwind: "$countries" }, { $group: { _id: "$countries", total: { $sum: 1 } } }, { $sort: { total: -1 } }])));
p(9, m.aggregate([{ $unwind: "$directors" }, { $group: { _id: "$directors", total: { $sum: 1 } } }, { $sort: { total: -1 } }, { $limit: 5 }]).toArray());
p(10, m.aggregate([{ $match: { "imdb.rating": { $type: "number" } } }, { $sort: { "imdb.rating": -1 } }, { $limit: 5 }, { $project: { title: 1, "imdb.rating": 1 } }]).toArray());
p(11, m.updateOne({ title: "Jaws" }, { $set: { etat: "culte" } }));
p(12, [m.findOne({ title: "Inception" }, { "imdb.votes": 1 }), m.updateOne({ title: "Inception" }, { $inc: { "imdb.votes": 100 } }), m.findOne({ title: "Inception" }, { "imdb.votes": 1 })]);
p(13, m.updateMany({}, { $unset: { poster: "" } }));
p(14, [m.find({ title: "Titanic" }, { year: 1, directors: 1 }).toArray(), m.updateOne({ title: "Titanic" }, { $set: { directors: ["James Cameron"] } })]);
p(15, m.aggregate([{ $match: { "imdb.rating": { $type: "number" }, year: { $type: "number" } } }, { $sort: { "imdb.rating": -1 } },
  { $group: { _id: { $subtract: ["$year", { $mod: ["$year", 10] }] }, film: { $first: "$title" }, note: { $first: "$imdb.rating" } } }, { $sort: { _id: 1 } }]).toArray());
p(16, m.find({ title: /^Star/ }, { title: 1 }).limit(5).toArray());
p(17, { total: m.countDocuments({ "genres.2": { $exists: true } }), ex: m.find({ "genres.2": { $exists: true } }, { title: 1, genres: 1 }).limit(5).toArray() });
p(18, m.find({ directors: "Christopher Nolan" }, { title: 1, year: 1, "imdb.rating": 1 }).toArray());
const plan = () => { const s = m.find({ year: 1999 }).explain("executionStats").executionStats; return { examines: s.totalDocsExamined, renvoyes: s.nReturned }; };
const avant = plan(); m.createIndex({ year: 1 }); p(19, { avant, apres: plan() });
