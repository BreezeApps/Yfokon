# Serveur Yfokon

Synchronise Yfokon entre vos appareils et le rend accessible dans un navigateur. Un seul programme, une base SQLite, pas de mot de passe : la connexion passe par votre SSO.

## Ce qu'il faut

- Une machine 64 bits (x86_64 ou ARM64) allumée en permanence : NAS, VPS, Raspberry Pi.
- Une adresse en **HTTPS**, par exemple `https://taches.exemple.fr`, assurée par un proxy (Caddy, nginx, celui du NAS).
- Un SSO compatible **OpenID Connect** : Authentik, Keycloak, Pocket ID, Google, etc.

L'administrateur du serveur peut lire les tâches : elles ne sont pas chiffrées dans la base.

## 1. Déclarer Yfokon dans le SSO

Créez un client **confidentiel** (avec secret), avec :

- adresse de retour : `https://taches.exemple.fr/auth/callback`
- scopes : `openid email`
- flux : « authorization code » (PKCE est utilisé)

Les jetons doivent être signés avec une clé du SSO (RS256, ES256, EdDSA...). La signature HS256 est refusée.

## 2. Démarrer le serveur

Copiez [`compose.yml`](compose.yml), remplissez les variables, puis lancez `docker compose up -d`.

| Variable | Rôle |
|---|---|
| `PUBLIC_URL` | Adresse publique, en HTTPS, sans chemin |
| `OIDC_ISSUER` | Adresse du SSO, exactement comme il l'annonce dans `/.well-known/openid-configuration` (attention au `/` final) |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Donnés par le SSO |
| `ADMIN_EMAILS` | Votre adresse, ou plusieurs séparées par des virgules. Elles peuvent se connecter et ouvrir [l'administration](#administrer), d'où elles autorisent les autres personnes |
| `TZ` | Fuseau horaire des statistiques, par exemple `Europe/Paris` |
| `OIDC_TRUST_EMAIL` | `true` si le SSO n'envoie pas `email_verified` et que vous faites confiance à ses adresses |
| `LISTEN`, `DATA_DIR` | Déjà réglées dans l'image Docker (`0.0.0.0:8080`, `/data`) |

Sans Docker, lancez le programme `yfokon-server` avec les mêmes variables, `DATA_DIR` compris.

**Dossier du NAS à la place du volume :** le serveur tourne avec l'utilisateur `1000:1000`. Le dossier doit lui appartenir, ou ajoutez `user: "UID:GID"` dans `compose.yml`.

## 3. Régler le proxy

Il doit transmettre les requêtes à `127.0.0.1:8080` et accepter des requêtes de **10 Mo** : le premier envoi contient toutes les tâches.

Caddy :

```
taches.exemple.fr {
    reverse_proxy 127.0.0.1:8080
}
```

nginx :

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 10m;
}
```

N'ajoutez pas une page de connexion du proxy devant Yfokon : les applis ne pourraient plus joindre le serveur.

## 4. Relier les appareils

- **Navigateur :** ouvrez l'adresse du serveur.
- **PC et Android :** Réglages, Synchronisation, saisissez l'adresse, puis « Se connecter ». Le navigateur s'ouvre pour la connexion, puis revient à l'appli. Sur téléphone, touchez « Ouvrir Yfokon » à la fin.

Les applis à partir de la 1.0.9 demandent un serveur aussi récent : mettez d'abord le serveur à jour. Les applis plus anciennes affichent encore un code à comparer.

## Partager un onglet

Menu de l'onglet (clic droit, ou ⋮ sur téléphone), « Partager l'onglet ». Seul son propriétaire peut le partager, en lecture ou en modification :

- **Avec un utilisateur** inscrit sur le serveur (une adresse autorisée par l'administrateur). Tapez au moins 3 caractères de son adresse e-mail et choisissez-le dans la liste, qui propose 5 adresses au plus. L'onglet apparaît parmi les siens, au plus tard à sa première connexion.
- **Par un lien**, pour un **utilisateur inscrit** ou **sans compte**. Pour un utilisateur inscrit, quiconque a le lien et un compte sur le serveur peut ajouter l'onglet sans que vous l'ayez choisi. Sans compte, toute personne qui a le lien voit l'onglet, et le modifie si vous l'avez permis. Un onglet peut avoir jusqu'à 20 liens, chacun avec ses droits.

Pour retirer un utilisateur ou supprimer un lien, sélectionnez-le d'abord dans sa liste. Un lien supprimé ne marche plus, mais les utilisateurs qui ont déjà ajouté l'onglet le gardent : retirez-les dans la liste des utilisateurs autorisés. Un utilisateur retiré ne reçoit plus rien, mais peut avoir copié ce qu'il a vu.

Supprimer un onglet qu'on a reçu, c'est seulement le quitter. Quand son propriétaire le supprime, ou que son compte est supprimé, il disparaît chez tout le monde.

## Administrer

Connectez-vous avec une adresse de `ADMIN_EMAILS` et ouvrez `https://taches.exemple.fr/admin`. Vous pouvez y :

- autoriser une personne ou retirer son accès, sans redémarrer ;
- voir ses appareils, les déconnecter, ou supprimer son compte, avec les onglets qu'elle partage ;
- voir la taille de la base, la compacter et télécharger une sauvegarde ;
- consulter des statistiques parfaitement inutiles.

La page ne montre jamais le contenu des tâches, mais la sauvegarde les contient toutes. Les administrateurs se changent uniquement dans `compose.yml`.

Avec `OIDC_TRUST_EMAIL=true`, vérifiez que personne ne peut choisir son adresse dans le SSO : il suffirait de prendre la vôtre pour devenir administrateur.

## Sauvegarder et restaurer

Ces commandes marchent pendant que le serveur tourne :

```sh
docker compose exec yfokon /yfokon-server backup /data/sauvegarde.db
docker compose cp yfokon:/data/sauvegarde.db .
docker compose exec yfokon /yfokon-server restore /data/sauvegarde.db
```

Ne copiez pas `yfokon-server.db` : la copie pourrait être incomplète. Après une restauration, les appareils renvoient ce qu'ils ont. Des éléments supprimés depuis la sauvegarde peuvent réapparaître. La liste des personnes autorisées depuis l'administration reste celle d'avant la restauration, sauf sur un serveur neuf.

## Retirer un accès

- Un appareil : Réglages, Appareils reliés, « Retirer ».
- Une personne : « Retirer l'accès » dans l'administration. Pour un administrateur, enlevez son adresse de `ADMIN_EMAILS` et redémarrez. La désactiver dans le SSO ne coupe pas ses appareils déjà reliés.

## En cas de problème

`docker compose logs yfokon` donne la cause exacte des échecs de connexion.

| Message | Cause probable |
|---|---|
| `discovery: ...` | `OIDC_ISSUER` inexact, ou SSO injoignable depuis le conteneur |
| `The SSO does not send "email_verified"` | Voir `OIDC_TRUST_EMAIL` |
| Erreur de certificat | Le SSO utilise une autorité privée : seules les autorités publiques sont reconnues |

## Développement

```sh
pnpm build:web                        # version web, dans dist-web/
cargo test --manifest-path server/Cargo.toml
pnpm test && pnpm test:e2e            # demandent Node 24
docker build -f server/Dockerfile -t yfokon-server .
```
