# <p align="center">Gestionnaire de listes de tâches</p>
# <p align="center">Yfokon</p>

![Tauri](https://img.shields.io/badge/Tauri-47848F?style=flat-square&logo=tauri&logoColor=white)
![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux%20%7C%20Android-lightgrey?style=flat-square)
![Release](https://img.shields.io/github/v/release/BreezeApps/yfokon?style=flat-square)
![Website](https://img.shields.io/badge/Website-https://breezeapps.marvideo.fr/Yfokon-0a0a0a?style=flat-square&logo=google-chrome&link=https://breezeapps.github.io/Yfokon/)
![GitHub Downloads](https://img.shields.io/github/downloads/BreezeApps/Yfokon/total?label=Number%20of%20downloads)

**Yfokon** est une application développée en **Tauri** qui permet de créer et gérer des listes de tâches. L’application est disponible pour Windows, Linux et Android.

## 📥 Installation
Pour utiliser l'application, rendez-vous sur [https://breezeapps.marvideo.fr/yfokon/](https://breezeapps.marvideo.fr/yfokon/) ou sur [Github Release](https://github.com/BreezeApps/Yfokon/releases/latest) pour télécharger la version adaptée à votre système.

## 🤝 Contribuer
Suivez les étapes ci-dessous pour mettre en place le projet en local, explorer le code et proposer des améliorations.

### Cloner le projet
Assurez-vous d’avoir [Git](https://git-scm.com) et [Node.js](https://nodejs.org/fr/) ainsi que [Tauri](https://tauri.app/v1/guides/getting-started/prerequisites/) installés.
Et les [prérequis](https://tauri.app/v1/guides/getting-started/prerequisites/#setting-up-mobile) pour mobile si vous le souhaitez.

```bash
# Cloner le dépôt
git clone https://github.com/BreezeApps/Yfokon.git
# Aller dans le répertoire du projet
cd Yfokon
# Installer les dépendances
pnpm install
```

### Démarrer en mode développement
```bash
# Lancer l'application en mode développement
pnpm tauri dev
# Pour Mobile
pnpm tauri android dev
# OU
pnpm tauri ios dev
```

### Créer des builds de développement
Pour générer des builds de l'application pour différentes plateformes en local :
```bash
# Build pour votre Système :
pnpm tauri build
# Build pour mobile :
pnpm tauri android build
# OU
pnpm tauri ios build
```

Les builds seront créés dans le dossier `src-tauri/target/release/bundle`.

### Publier sur F-Droid
La fiche (textes, icône, nouveautés) est dans `fastlane/metadata/android/`, et la recette de compilation dans `fdroid/fr.breezeapps.yfokon.yml`.

À chaque version :
1. Dans `src-tauri/tauri.conf.json`, changer `version` et `bundle.android.versionCode` (`1.2.3` donne `1002003`), ainsi que `version` dans `package.json`.
2. Décrire les nouveautés dans `changelogs/`, en français et en anglais. Chaque architecture a son APK et son numéro, donc son fichier : `1.2.3` donne `10020031.txt` à `10020034.txt`. `pnpm test` signale un oubli.
3. Publier la version : F-Droid la détecte grâce à son tag `v1.2.3`.

F-Droid garde la signature de l'APK publié sur GitHub s'il obtient exactement le même en compilant. Les versions des outils doivent donc rester identiques dans la recette et dans `.github/actions/android-setup/action.yml` (`pnpm test` signale un écart). Le workflow `android trial` compile l'APK signé sans rien publier, pour comparer.

Pour la première demande, une fois le tag `v1.0.10` publié : dans la recette, remplacer la valeur de `commit` par le hash complet (`git rev-parse v1.0.10^{commit}`), puis proposer la recette dans `metadata/` sur [fdroiddata](https://gitlab.com/fdroid/fdroiddata).

## 🚀 Fonctionnalités
- **Gestion de listes de tâches :**
- Sécurité : vos tâches restent sur votre appareil, sauf si vous le reliez à un serveur Yfokon.
- Simplicité : Yfokon se concentre sur les fonctions essentielles.
- Yfokon permet de :
  - Créer, supprimer et mettre à jour des listes de tâches regroupées dans un onglet.
  - Créer, supprimer et mettre à jour les onglets.
  - Créer, supprimer et mettre à jour les tâches dans chaque liste.
  - Chaque tâche est décrite par un titre (obligatoire), et facultativement par un court texte et une date d’échéance.
  - Déplacer, avec la souris, les tâches d'une liste à l'autre au sein d'un onglet.
  - Déplacer, avec la souris, les tâches au sein d'une liste.

- Toute modification est enregistrée automatiquement.
- Une notification prévient quand une tâche arrive à échéance. Sur ordinateur, l'application doit être ouverte ; sinon, la notification arrive au prochain lancement.
- Un widget Android affiche les tâches à venir sur l'écran d'accueil.
- On peut exporter en pdf les listes d'un onglet et les tâches d'une liste.
- Données :
 Les données sont gérées dans une base de données au format SQLite. Vous pouvez :
    - Choisir l'emplacement de la base de données.
    - Sauvegarder la base de données.
- **Synchronisation (facultative) :** en reliant vos appareils à un [serveur Yfokon](server/README.md) que vous installez, vous retrouvez les mêmes tâches sur PC, sur Android et dans un navigateur. Vous pouvez aussi partager un onglet, avec une personne ou par un lien. Sans serveur, tout reste sur votre appareil.
- **Multi-plateforme :** Compatible avec Windows, Linux et Android.

## 🖼️ Aperçu
<img src="https://breezeapps.marvideo.fr/yfokon/assets/screenshots.png" width="1000"/>

## 🔗 Liens utiles
- **Site web :** [https://breezeapps.marvideo.fr/yfokon/](https://breezeapps.marvideo.fr/yfokon/)
- **Documentation :** [https://github.com/BreezeApps/Yfokon/wiki](https://github.com/BreezeApps/Yfokon/wiki)
- **Communauté :** [https://github.com/BreezeApps/Yfokon/discussions](https://github.com/BreezeApps/Yfokon/discussions)

## 🛠️ Technologies utilisées
![TypeScriptTauri](https://img.shields.io/badge/TypeScript-white?style=flat-square&logo=typescript&logoColor=black)
![Tauri](https://img.shields.io/badge/Tauri-47848F?style=flat-square&logo=tauri&logoColor=white)
![HTML5](https://img.shields.io/badge/HTML5-%23E34F26.svg?style=flat-square&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-%231572B6.svg?style=flat-square&logo=css3&logoColor=white)

## 📝 Licence
Yfokon est un logiciel libre, sous licence GNU GPL version 3 : voir le fichier [LICENSE](LICENSE). Jusqu'à la version 1.0.1, il était sous licence Creative Commons BY-NC 4.0.
