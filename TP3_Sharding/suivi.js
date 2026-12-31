// Usage : mongosh suivi.js   (affiche la répartition actuelle)
const c = db.getSiblingDB("config"), a = db.getSiblingDB("admin");
const d = a.aggregate([{ $shardedDataDistribution: {} }, { $match: { ns: "mabasefilms.films" } }]).toArray()[0];
const uuid = c.collections.findOne({ _id: "mabasefilms.films" }).uuid;
const n = {}; c.chunks.find({ uuid }).forEach(x => n[x.shard] = (n[x.shard] || 0) + 1);
print(new Date().toISOString().slice(11, 19), (d ? d.shards : []).map(s =>
  `${s.shardName} : ${s.numOwnedDocuments} docs, ${(s.ownedSizeBytes / 1048576).toFixed(1)} Mo, ${n[s.shardName] || 0} chunk(s)`).join(" | "));
