"""Complète la collection jusqu'à 1 000 000 de films, par lots de 1000 (mêmes données que monappunparun.py)."""
import random, time
from pymongo import MongoClient

col = MongoClient("mongodb://localhost:27017/")["mabasefilms"]["films"]
titres = ["La Nuit Rouge", "Les Portes du Vent", "Le Dernier Voyage",
          "L'Ombre du Temps", "Rêves Perdus", "L'Homme Silencieux"]
genres = ["Action", "Comédie", "Drame", "Horreur", "Science-Fiction", "Aventure"]
realisateurs = ["Samir Y.", "Claude G.", "Francois C.", "Pascal U.", "Thomas K.", "Nadia Z."]

def film():
    return {"titre": random.choice(titres), "genre": random.choice(genres), "année": random.randint(1980, 2025),
            "réalisateur": random.choice(realisateurs), "durée_minutes": random.randint(80, 180)}

deja = col.count_documents({})
reste, debut = 1_000_000 - deja, time.time()
for i in range(0, reste, 1000):
    col.insert_many([film() for _ in range(min(1000, reste - i))], ordered=False)
d = time.time() - debut
print(f"{deja} déjà présents, {reste} ajoutés en {d:.1f} s ({reste / d:.0f} films/s)")
