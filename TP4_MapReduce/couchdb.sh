#!/usr/bin/env bash
# Manipulations de la vidéo 1 puis vues MapReduce. Supprime et recrée les bases films et matrice.
# Usage : U=http://admin:password@localhost:5984 ./couchdb.sh
cd "$(dirname "$0")"; U=${U:-http://admin:password@localhost:5984}
J='Content-Type: application/json'
r() { echo "$1"; shift; curl -s "$@" | cut -c1-300; echo; }
curl -s -X DELETE $U/films >/dev/null; curl -s -X DELETE $U/matrice >/dev/null
r "GET /" $U/
r "PUT /films" -X PUT $U/films
r "PUT /films/doc" -X PUT $U/films/doc -d '{"cle":"valeur"}'
r "PUT /films/doc (bis)" -X PUT $U/films/doc -d '{"nom":"Youssef"}'
r "PUT /films/doc1" -X PUT $U/films/doc1 -d '{"nom":"Youssef"}'
r "POST /films" -X POST $U/films -H "$J" -d '{"title":"Sans identifiant"}'
REV=$(curl -s $U/films/doc | sed 's/.*"_rev":"\([^"]*\)".*/\1/')
r "DELETE /films/doc" -X DELETE "$U/films/doc?rev=$REV"
curl -s -X DELETE $U/films >/dev/null; curl -s -X PUT $U/films >/dev/null
echo "POST /films/_bulk_docs"; curl -s -X POST $U/films/_bulk_docs -H "$J" -d @films_couchDB.json | grep -o '"ok":true' | wc -l
r "GET /films/movie:11" "$U/films/movie:11"
curl -s -X PUT $U/films/_design/demo -H "$J" -d @vues_films.json; curl -s -X PUT $U/matrice; curl -s -X POST $U/matrice/_bulk_docs -H "$J" -d @matrice.json >/dev/null
curl -s -X PUT $U/matrice/_design/demo -H "$J" -d @vues_matrice.json
V=films/_design/demo/_view
r "map seul (par_annee)" "$U/$V/par_annee?reduce=false&limit=3"
r "reduce group=true (par_annee)" "$U/$V/par_annee?group=true&limit=4"
r "par_acteur" "$U/$V/par_acteur?group=true&startkey=%22Charles%20C%22&limit=3"
r "norme2" "$U/matrice/_design/demo/_view/norme2?group=true"
r "produit" "$U/matrice/_design/demo/_view/produit?group=true"
