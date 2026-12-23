# Héberger Melovix en respectant le RGPD

Ce document aide la personne qui héberge un serveur Melovix. Il décrit ce que fait le logiciel et ce qui reste à sa charge. Il ne remplace pas l'avis d'un juriste.

## Suis-je concerné ?

- **Soirée privée, en famille ou entre amis, sur ton réseau** : le RGPD ne s'applique en principe pas aux activités strictement personnelles ou domestiques (article 2). Les protections du logiciel restent actives.
- **Serveur ouvert à d'autres personnes** (sur internet, dans une association, un bar, une école…) : tu es **responsable de traitement**. Suis la liste ci-dessous.

## À faire avant d'ouvrir un serveur au public

- [ ] Indiquer qui tu es et comment te joindre : variables `RESPONSABLE` et `CONTACT`. Elles s'affichent sur la page légale (article 13). Sans elles, un avertissement apparaît au démarrage.
- [ ] Servir le jeu en **HTTPS** (`PUBLIC_URL=https://…`, et `TRUST_PROXY=1` derrière un proxy). Sans HTTPS, mots de passe et photos circulent en clair (article 32).
- [ ] Choisir de préférence un hébergeur dans l'Union européenne, et accepter son accord de sous-traitance (article 28).
- [ ] Limiter l'accès au dossier `data/` à la seule personne qui administre le serveur, et chiffrer le disque si possible.
- [ ] Si tu sauvegardes `data/`, effacer les sauvegardes au bout de 30 jours au plus : elles peuvent contenir des comptes supprimés depuis.
- [ ] Désactiver ou limiter les journaux d'accès du proxy, qui contiennent des adresses IP (Melovix n'en écrit aucun).
- [ ] Compléter le registre ci-dessous avec ton nom et le conserver.

```powershell
$env:RESPONSABLE = "Prénom Nom"; $env:CONTACT = "adresse@exemple.fr"; npm start
```

## Registre des traitements (article 30)

| | Partie en cours (invités et comptes) | Comptes joueurs | Protection contre les abus |
|---|---|---|---|
| **Finalité** | Faire jouer les participants d'un salon | Garder la progression, les succès et les amis | Empêcher les attaques et faire respecter une exclusion |
| **Base légale** | Exécution du service demandé ; consentement pour le selfie | Exécution du service demandé ; consentement pour le selfie et le classement public | Intérêt légitime |
| **Données** | Pseudo, avatar ou selfie, réponses, scores | Pseudo, mot de passe haché, avatar ou selfie, statistiques, succès, amis, dates de connexion, sessions hachées | Adresse IP, identifiant d'appareil aléatoire |
| **Durée** | Le temps du salon, en mémoire | Jusqu'à la suppression, ou 2 ans sans connexion | 30 minutes pour les compteurs, le temps du salon pour une exclusion |
| **Destinataires** | Joueurs du salon | Le titulaire, ses amis mutuels, les joueurs de son salon ; tout le monde s'il a choisi le classement public | Aucun |
| **Hors UE** | Non | Non (selon ton hébergeur) | Non |

Deezer fournit les extraits et les pochettes au serveur, qui les relaie : il ne reçoit aucune donnée des joueurs.

## Répondre aux demandes des joueurs

Tu as **un mois** pour répondre (article 12).

| Droit | Comment |
|---|---|
| Accès, portabilité | Profil → « Télécharger mes données » |
| Rectification | Profil → « Changer de pseudo », avatar, mot de passe |
| Effacement | Profil → « Supprimer mon compte » |
| Opposition, retrait du consentement | Profil → case du classement public ; remplacer le selfie par une icône |
| Appareil | Page légale → « Effacer les données de cet appareil » |

**Joueur sans mot de passe ni code de secours, ou demande d'un parent :** vérifie que la demande vient bien de la bonne personne, arrête le serveur, retire le compte de `data/accounts.json` (l'objet entier, et son `id` des listes `friends` des autres comptes), puis relance.

## En cas de fuite de données

1. Arrêter le serveur et garder une trace de ce qui s'est passé (date, données et nombre de personnes touchées).
2. Prévenir la CNIL **sous 72 heures** s'il existe un risque pour les joueurs : <https://www.cnil.fr/fr/notifier-une-violation-de-donnees-personnelles> (article 33).
3. Prévenir les joueurs si le risque est élevé (article 34). Melovix n'a pas leur adresse e-mail : affiche un message sur le site.
4. Vider les listes `sessions` de `data/accounts.json` avant de relancer, pour déconnecter tout le monde, et demander à chacun de changer de mot de passe.
