#!/usr/bin/env bash
# Rejoue les manipulations des deux vidéos. Prérequis : mongod et mongosh dans le PATH, ports 27018 à 27021 libres.
set -u
D=$(mktemp -d); declare -A PID
start() { mkdir -p "$D/$1"; mongod --replSet monReplica --port "$1" --dbpath "$D/$1" --bind_ip localhost --logpath "$D/$1.log" >/dev/null 2>&1 & PID[$1]=$!; }
trap 'kill "${PID[@]}" 2>/dev/null; wait 2>/dev/null; rm -rf "$D"' EXIT
m() { mongosh --quiet --port "$1" --eval "$2"; }
attendre() { for _ in $(seq 60); do m "$1" 1 >/dev/null 2>&1 && return; sleep 1; done; }
etat='rs.status().members.forEach(x => print("  ", x.name, x.stateStr))'
essai() { echo "try { $1 } catch (e) { print('  erreur :', e.codeName || e.message) }"; }

echo "1. Trois serveurs"; for p in 27018 27019 27020; do start $p; done; for p in 27018 27019 27020; do attendre $p; done
echo "2. rs.initiate() puis rs.add()"
m 27018 'rs.initiate({_id:"monReplica",members:[{_id:0,host:"localhost:27018"}]}).ok'; sleep 12
m 27018 'print(rs.add("localhost:27019").ok)'; sleep 8; m 27018 'print(rs.add("localhost:27020").ok)'; sleep 12
m 27018 "$etat"
m 27018 'rs.conf().members.forEach(x => print("  ", x.host, "priority", x.priority, "votes", x.votes))'
echo "3. Insertion sur le primaire"
m 27018 'db=db.getSiblingDB("demo1"); db.createCollection("personne"); db.personne.insertMany([{nom:"Dupont"},{nom:"Codd"},{nom:"Martin"}],{writeConcern:{w:3}}); print("  lus :", db.personne.countDocuments())'
echo "4. Sur le secondaire 27019"
m 27019 "db=db.getSiblingDB('demo1'); db.getMongo().setReadPref('primary'); $(essai 'print(db.personne.find().toArray().length)')"
m 27019 "db=db.getSiblingDB('demo1'); db.getMongo().setReadPref('secondary'); print('  lus avec readPref secondary :', db.personne.find().toArray().length); $(essai 'db.personne.insertOne({nom:"X"})')"
m 27018 'rs.printSecondaryReplicationInfo()'
echo "5. Bascule manuelle : rs.stepDown()"
m 27018 'try { rs.stepDown(60) } catch (e) {}' >/dev/null; sleep 14; m 27018 "$etat"
P=$(m 27018 'print(rs.status().members.find(x => x.stateStr=="PRIMARY").name.split(":")[1])')
echo "6. Arrêt du primaire $P"
t=$(date +%s%N); kill -INT "${PID[$P]}"; wait "${PID[$P]}" 2>/dev/null
for q in 27018 27019 27020; do [ $q != "$P" ] && A=$q; done
until m $A 'print(rs.status().members.some(x=>x.stateStr=="PRIMARY"&&x.health==1))' 2>/dev/null | grep -q true; do sleep .2; done
echo "  nouveau primaire en $(( ($(date +%s%N)-t)/1000000 )) ms"; m $A "$etat"
echo "7. Retour de $P"; start "$P"; attendre "$P"; sleep 12; m $A "$etat"
echo "8. Arbitre sur 27021"; start 27021; attendre 27021
N=$(m $A 'print(rs.status().members.find(x => x.stateStr=="PRIMARY").name.split(":")[1])')
m $N "$(essai 'rs.addArb("localhost:27021")')"
m $N 'db.adminCommand({setDefaultRWConcern:1,defaultWriteConcern:{w:"majority"}}).ok; print("  après setDefaultRWConcern :", rs.addArb("localhost:27021").ok)'; sleep 12
m $N "$etat"
m $N 'const a=rs.conf().members.find(x=>x.arbiterOnly); print("  arbitre : votes", a.votes, "priority", a.priority)'
