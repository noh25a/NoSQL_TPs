#!/usr/bin/env bash
# Monte le cluster de l'énoncé dans ./donnees. Arrêt : ./cluster.sh stop
# Prérequis : mongod, mongos et mongosh dans le PATH, ports 27017, 27019, 20004 et 20005 libres.
cd "$(dirname "$0")"
if [ "${1:-}" = stop ]; then kill $(cat donnees/pids); exit; fi
mkdir -p donnees/{configsvrdb,serv1,serv2}; : > donnees/pids
lancer() { "$@" >/dev/null 2>&1 & echo $! >> donnees/pids; }
attendre() { until mongosh --quiet --port "$1" --eval 1 >/dev/null 2>&1; do sleep 1; done; }
lancer mongod --configsvr --replSet replicaconfig --dbpath donnees/configsvrdb --port 27019 --logpath donnees/config.log
lancer mongod --replSet replicashard1 --dbpath donnees/serv1 --shardsvr --port 20004 --logpath donnees/serv1.log
lancer mongod --replSet replicashard2 --dbpath donnees/serv2 --shardsvr --port 20005 --logpath donnees/serv2.log
for x in replicaconfig:27019 replicashard1:20004 replicashard2:20005; do
  attendre ${x#*:}
  mongosh --quiet --port ${x#*:} --eval "rs.initiate({_id:'${x%:*}',members:[{_id:0,host:'localhost:${x#*:}'}]}).ok"
done
sleep 8
lancer mongos --configdb replicaconfig/localhost:27019 --logpath donnees/mongos.log
attendre 27017
mongosh --quiet --eval '
  sh.addShard("replicashard1/localhost:20004"); sh.addShard("replicashard2/localhost:20005");
  sh.enableSharding("mabasefilms"); sh.shardCollection("mabasefilms.films", {titre: 1});
  print(db.adminCommand({listShards:1}).shards.map(s => s._id).join(", "))'
