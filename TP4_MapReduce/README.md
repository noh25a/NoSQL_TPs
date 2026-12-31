# TP n°4 : MapReduce avec CouchDB et MongoDB

Sommaire : [CouchDB](#1-couchdb) · [MapReduce](#2-mapreduce) · [Matrice](#3-matrice-de-liens) · [MongoDB](#4-mapreduce-avec-mongodb)

## 1. CouchDB

CouchDB est une base documentaire libre de la fondation Apache. Elle stocke des documents JSON sans schéma imposé et se pilote en HTTP, sans client particulier.

| Verbe | Usage |
|---|---|
| `GET` | lire une ressource |
| `PUT` | créer ou remplacer une ressource dont on donne l'adresse |
| `POST` | envoyer des données à une ressource |
| `DELETE` | supprimer |

### Installation

```bash
docker run -d --name couchdbdemo -e COUCHDB_USER=admin -e COUCHDB_PASSWORD=password \
  -p 5984:5984 -v couchdata:/opt/couchdb/data couchdb
```

`-d` lance le conteneur en arrière-plan, `-e` définit le compte administrateur et `-p` expose le port 5984. L'option `-v` conserve les données si l'on supprime le conteneur. L'interface graphique, Fauxton, est à l'adresse `http://localhost:5984/_utils`.

### Manipulations

Le script `couchdb.sh` les rejoue toutes. Attention : il supprime et recrée les bases `films` et `matrice`. J'ai utilisé CouchDB 3.3.1, avec `U=http://admin:password@localhost:5984`.

| Commande | Réponse |
|---|---|
| `curl $U/` | message d'accueil et version |
| `curl -X PUT $U/films` | `{"ok":true}` |
| `curl -X PUT $U/films/doc -d '{"cle":"valeur"}'` | `"ok":true`, avec `"rev":"1-0f3b..."` |
| la même adresse avec un autre contenu | `"error":"conflict"` |
| `curl -X PUT $U/films/doc1 -d '{"nom":"Youssef"}'` | `"ok":true` |
| `curl -X POST $U/films -H "Content-Type: application/json" -d '{...}'` | `"ok":true`, identifiant créé par CouchDB |
| `curl -X DELETE "$U/films/doc?rev=1-0f3b..."` | `"ok":true` |

Le conflit vient du numéro de révision `_rev`. Pour modifier ou supprimer un document, il faut fournir sa révision actuelle. Si quelqu'un l'a changé entre-temps, CouchDB refuse et la modification de l'autre n'est pas écrasée.

**Import en masse**

```bash
curl -X POST $U/films/_bulk_docs -H "Content-Type: application/json" -d @films_couchDB.json
curl $U/films/movie:11
```

Les 278 films sont insérés en une requête, puis on en lit un par son identifiant.

**Ce que l'on gagne et ce que l'on perd.** Un film contient directement ses acteurs, donc une seule lecture suffit, sans jointure. En contrepartie, un acteur présent dans plusieurs films est recopié à chaque fois. Si l'on corrige sa date de naissance dans un film et pas dans les autres, les données deviennent incohérentes. Le modèle relationnel évite ce problème grâce à la normalisation.

## 2. MapReduce

### L'idée

Supposons qu'une classe doive compter, par année, les films d'une grande pile de fiches. On distribue les fiches. Chaque élève lit les siennes et écrit un petit papier par film avec l'année : c'est **map**. On rassemble ensuite les papiers de la même année : c'est le **tri** (*shuffle and sort*). Enfin, d'autres élèves comptent chacun un tas : c'est **reduce**.

```mermaid
flowchart LR
  F1[Le Kid, 1921] --> M1[map] --> K1["(1921, Le Kid)"]
  F2[Film A, 1936] --> M2[map] --> K2["(1936, Film A)"]
  F3[Film B, 1936] --> M3[map] --> K3["(1936, Film B)"]
  K1 --> T{{tri par clé}}
  K2 --> T
  K3 --> T
  T --> R1["reduce 1921 : 1"]
  T --> R2["reduce 1936 : 2"]
```

- `map` traite un document à la fois, sans regarder les autres. On peut donc répartir les documents entre plusieurs serveurs.
- Elle peut émettre zéro, un ou plusieurs couples `(clé, valeur)`. La clé joue le rôle du `GROUP BY` en SQL, et c'est le choix le plus important.
- `reduce` reçoit les valeurs d'une même clé et les agrège.

CouchDB enregistre le résultat de `map`, et `reduce` y est facultative. On peut donc observer l'étape intermédiaire.

### Nombre de films par année

```javascript
function (doc) { emit(doc.year, doc.title); }
```

Résultat de `map` seule (`?reduce=false`), déjà trié par clé :
```
1921  Le Kid
1927  L'Aurore
1931  M le maudit
```

```javascript
function (keys, values, rereduce) { return rereduce ? sum(values) : values.length; }
```

Avec `?group=true` : 1921 → 1, 1927 → 1, 1931 → 1, 1936 → 2.

**Le paramètre `rereduce`.** CouchDB peut réduire les valeurs par paquets, puis réduire les résultats de ces paquets. Au premier passage, on compte les valeurs. Au second, on reçoit des nombres déjà comptés et il faut les additionner. Avec `values.length` seul, on compterait les paquets.

### Nombre de films par acteur

```javascript
function (doc) {
  (doc.actors || []).forEach(function (a) {
    emit(a.first_name + ' ' + a.last_name, doc.title);
  });
}
```

Un film émet cette fois autant de couples qu'il a d'acteurs. La fonction `reduce` est la même. Exemple : Charles Laughton → 1.

Dans Fauxton, on crée ces vues avec *New View*, puis on coche *Reduce* dans les options pour voir le résultat agrégé. Elles sont aussi dans `vues_films.json`.

## 3. Matrice de liens

### 3.1 Modèle

M est une matrice N × N, où M<sub>ij</sub> est le poids du lien de la page P<sub>i</sub> vers la page P<sub>j</sub>. Une page ne pointe que vers quelques autres, donc presque toutes les cases valent 0. Je stocke un document par page, avec ses seuls liens existants :

```json
{ "_id": "P1", "liens": [ { "cible": 2, "poids": 0.5 }, { "cible": 3, "poids": 0.5 } ] }
```

La collection C contient ces N documents. Exemple utilisé :

```
        P1     P2     P3     P4
P1   [  0     0,5    0,5     0   ]
P2   [ 0,25    0     0,25   0,5  ]        W = (0,1 ; 0,2 ; 0,3 ; 0,4)
P3   [  0      0      0      1   ]
P4   [ 0,5    0,5     0      0   ]
```

### 3.2 Norme de chaque ligne

‖V‖ = √(v₁² + v₂² + … + v<sub>N</sub>²). Les cases nulles ne comptent pas, donc le modèle creux suffit.

```javascript
// map
function (doc) {
  doc.liens.forEach(function (l) { emit(doc._id, l.poids * l.poids); });
}
// reduce
_sum
```

On prend la racine à la fin, en lisant la vue. La mettre dans `reduce` serait une erreur à cause des réductions par paquets : pour des carrés 9 et 16 traités séparément, on obtiendrait √9 + √16 = 7 au lieu de √25 = 5.

### 3.3 Produit M × W

φ<sub>i</sub> = Σ<sub>j</sub> M<sub>ij</sub> · w<sub>j</sub>, avec W accessible en mémoire par `map`.

```javascript
// map
function (doc) {
  var W = [0.1, 0.2, 0.3, 0.4];
  doc.liens.forEach(function (l) { emit(doc._id, l.poids * W[l.cible - 1]); });
}
// reduce
_sum
```

### 3.4 Résultats

| Page | Somme des carrés | Norme | φ |
|---|---|---|---|
| P1 | 0,5 | 0,7071 | 0,25 |
| P2 | 0,375 | 0,6124 | 0,3 |
| P3 | 1 | 1 | 0,4 |
| P4 | 0,5 | 0,7071 | 0,15 |

Vérification pour P2 : 0,25 × 0,1 + 0,25 × 0,3 + 0,5 × 0,4 = 0,3. Un calcul direct donne les mêmes valeurs pour les quatre pages.

PageRank répète ce produit jusqu'à ce que W se stabilise. Avec CouchDB, W est écrit dans la vue, donc chaque itération oblige à recalculer tout l'index. Cela convient à l'exercice, mais pas à un vrai PageRank.

## 4. MapReduce avec MongoDB

```bash
mongosh lesfilms mapreduce_mongodb.js
```

J'utilise la collection `films` du TP n°1, car le fichier fourni pour CouchDB n'a pas de notes. Trois points à connaître :

- `mapReduce` est déprécié depuis MongoDB 5.0 et un avertissement s'affiche. La documentation recommande `aggregate()`, que j'ai utilisé pour contrôler les questions 2, 7, 8 et 10.
- Dans `map`, le document est `this`.
- Il faut écrire `function (k, v) {...}`. Avec une fonction fléchée passée à `reduce`, MongoDB a renvoyé le code de la fonction au lieu du résultat.

Fonctions communes à plusieurs questions :

```javascript
const somme   = function (k, v) { return Array.sum(v); };
const cumul   = function (k, v) { return v.reduce((a, b) => ({ s: a.s + b.s, n: a.n + b.n }), { s: 0, n: 0 }); };
const diviser = function (k, v) { return v.s / v.n; };
```

Une moyenne ne peut pas se calculer directement dans `reduce`, car MongoDB peut l'appeler plusieurs fois pour une même clé. La moyenne de 10, 20 et 60 vaut 30, mais en réduisant d'abord (10, 20) on obtient 15, puis (15, 60) donne 37,5. On cumule donc la somme `s` et l'effectif `n`, et on divise une seule fois dans `finalize`.

**1. Nombre total de films : 278**
```javascript
db.films.mapReduce(function () { emit("total", 1); }, somme, { out: { inline: 1 } })
```
Les autres questions suivent la même forme, donc je ne donne que ce qui change.

**2. Films par genre**
```javascript
function () { emit(this.genre, 1); }        // reduce : somme
```
Drame 96, Action 36, Crime 29, Comédie 25, Aventure 22 (22 genres).

**3. Films par réalisateur**
```javascript
function () { emit(this.director.first_name + " " + this.director.last_name, 1); }   // somme
```
Steven Spielberg 13, Alfred Hitchcock 10, Woody Allen 8, Christopher Nolan 7, Quentin Tarantino 7 (133 réalisateurs).

**4. Acteurs uniques : 1210**
```javascript
function () { this.actors.forEach(a => emit(a.first_name + " " + a.last_name, 1)); }   // somme
```
Chaque acteur donne une clé, et on compte les clés obtenues. Deux homonymes seraient confondus.

**5. Films par année**
```javascript
function () { emit(this.year, 1); }         // somme
```
82 années, de 1921 (1 film) à 2019. 1936 en compte 2.

**6. Note moyenne par film**
```javascript
function () { this.grades.forEach(g => emit(this._id + " " + this.title, { s: g.note, n: 1 })); }
// reduce : cumul, finalize : diviser
```
Jurassic Park 89,25 ; Les Aventuriers de l'arche perdue 84,75 ; Out of Africa 83,75.

**7. Note moyenne par genre**
```javascript
function () { this.grades.forEach(g => emit(this.genre, { s: g.note, n: 1 })); }   // cumul, diviser
```
Histoire 83,75 ; War 70 ; Guerre 69,5. « War » et « Guerre » désignent le même genre en deux langues. Les genres rares arrivent facilement en tête : Histoire ne compte qu'un film.

**8. Note moyenne par réalisateur.** Même code, avec le nom du réalisateur comme clé. William Wyler 79,25 ; Wolfgang Petersen 75,25 ; Mati Diop 75.

**9. Film avec la note la plus élevée**
```javascript
// map
function () { emit("max", { titres: [this.title], note: Math.max(...this.grades.map(g => g.note)) }); }
// reduce
function (k, v) {
  const m = Math.max(...v.map(x => x.note));
  return { note: m, titres: [].concat(...v.filter(x => x.note === m).map(x => x.titres)) };
}
```
Le maximum est 100 et 18 films sont à égalité, dont Taxi Driver, Ben-Hur, The Thing et Volte/Face. En ne gardant qu'un titre, on aurait caché cette égalité.

**10. Notes supérieures à 70 : 317**
```javascript
function () { emit("notes > 70", this.grades.filter(g => g.note > 70).length); }   // somme
```

**11. Acteurs par genre, sans doublons**
```javascript
// map
function () { emit(this.genre, { a: this.actors.map(x => x.first_name + " " + x.last_name) }); }
// reduce
function (k, v) { return { a: [...new Set([].concat(...v.map(x => x.a)))] }; }
// finalize
function (k, v) { return [...new Set(v.a)].sort(); }
```
`Set` retire les doublons. Drame réunit 488 acteurs, Action 188, Crime 154. Le doublon est aussi retiré dans `finalize`, car `reduce` n'est pas appelée pour une clé qui n'a qu'une valeur.

**12. Acteurs les plus présents.** Même calcul qu'à la question 4, trié par valeur décroissante : Harrison Ford 13, Robert De Niro 8, Al Pacino 7, Kirsten Dunst 7.

**13. Films par grade majoritaire**
```javascript
function () {
  const c = {};
  this.grades.forEach(g => c[g.grade] = (c[g.grade] || 0) + 1);
  const m = Math.max(...Object.values(c));
  emit(Object.keys(c).filter(k => c[k] === m).sort()[0], { n: 1, t: [this.title] });
}
// reduce
function (k, v) { return { n: Array.sum(v.map(x => x.n)), t: [].concat(...v.map(x => x.t)) }; }
```

| A | B | C | D | E | F |
|---|---|---|---|---|---|
| 92 | 61 | 39 | 34 | 33 | 19 |

En cas d'égalité, je retiens la meilleure lettre. Ce choix gonfle les premières colonnes, car chaque film n'a que quatre notes.

**14. Note moyenne par année.** Même code qu'à la question 7, avec `this.year` comme clé. 1921 : 51,25 ; 1927 : 33,5 ; 1931 : 68,25 ; 1936 : 58.

**15. Réalisateurs dont la moyenne dépasse 80.** On reprend la question 8 et on filtre le résultat :
```javascript
resultat.filter(x => x.value > 80)
```
Aucun réalisateur ne passe le seuil. Le meilleur, William Wyler, est à 79,25. Le filtre se fait après `mapReduce`, puisque la moyenne n'est connue qu'à la fin.

## Bilan

La difficulté de MapReduce est de trouver la bonne clé, puis une agrégation qui reste juste quand elle est faite en plusieurs fois. Une somme passe sans précaution. La norme et la moyenne demandent de reporter la racine ou la division à la dernière étape.
