# Notes de version
## 0.3.4 — 2026.12.15

- Corrige le bouton « Voir le dialogue original et le contexte » des preuves d’une carte pour qu’il ouvre le passage correspondant, et rétablit les styles manquants des liens de citation et du pagineur dans les versions publiques.

## 0.3.3 — 2026.12.15

- Les cartes de bilan commencent maintenant par un jugement clair, pas par le résumé de l’événement ; l’événement concret devient la première phrase du corps. La carte s’ouvre sur place pour montrer la raison, les preuves et le détail. Le tiroir latéral, le nombre de sources, « À vérifier » et l’ornement latéral en croissant disparaissent.
- La page d’accueil retire le titre « Voix » pour que les citations commencent plus haut ; « Outils et environnement » passe juste avant la couverture.
- Les libellés et les critères de direction sont réécrits en langage clair (« Ce qui fonde le jugement » / « Autre explication »). Les instructions demandent une position impartiale mais explicite dès que les preuves suffisent, et désignent l’IA par le terme habituel de la langue de rédaction, sans « ça / elle ».
- L’écran d’attente s’actualise toutes les 0,4 s, distingue le repérage de la lecture, affiche la phase de l’agent source et l’état de chaque source, et indique l’organisation, la synthèse, le peaufinage et l’enregistrement.
- La section Voix de l’accueil mélange désormais presque à égalité cartes d’IA et d’amis. Le sous-titre et le formulaire d’ajout ont disparu, et les cartes occupent toute la hauteur disponible sur grand écran.
- Les capsules de période et de modèle ont maintenant la même largeur, les boussoles des huit civilisations sont plus ornées, et dans DSH le glissement de la zone de titre supérieure déplace de nouveau la fenêtre.
- Affiche la progression de lecture pendant que les enregistrements locaux sont lus. Le comptage reste local et n’ajoute aucun appel au modèle.
- Les fournisseurs de plugins connectés issus de `plugin-providers.json` de NovaDesk sont désormais fusionnés avec `providers.json` dans la liste des fournisseurs de synthèse.

## 0.3.2 — 2026.12.12

- Après une interruption, le panneau affiche correctement la progression du prochain débrief lancé.
- Vous pouvez désormais interrompre un débrief en cours sans enregistrer de brouillon partiel et le relancer immédiatement. En cas d’échec, des détails sûrs de diagnostic (étape, code HTTP ou code d’erreur) s’affichent sous le message.
- Sur la page d’accueil, les silhouettes se retournent et continuent de fuir quand le pointeur les suit, puis reviennent doucement à leur place.
- Merci à @Clever530 pour la première implémentation et les tests de l’interruption et du diagnostic.

## 0.3.1 — 2026.12.10

- Les références sont vérifiées dans le texte source avant l’enregistrement. Si la traduction du journal manque, la version anglaise s’affiche.
- Garantit l’existence du dossier d’export avant son ouverture et ouvre le dossier d’export si le fichier cible n’existe plus.
- Ajoute la prise en charge complète du coréen (`한국어`) : interface, barre latérale (`복기`), prompts, catalogue de 16 méthodes, export HTML interactif hors ligne et les 62 entrées de Voix.
- Ajoute des notes de version en 9 langues (`CHANGELOG.md` + `changelog/<lang>.md`), commutées automatiquement selon la langue active avec repli sur l’anglais.
- Lisse la trajectoire du Soleil et de la Lune en un arc continu avec fondu à l’horizon, supprimant les sauts de midi/minuit et les coupures nettes à 6h/18h.
- Accélère la génération grâce aux références courtes en mémoire (`[E01]` + vérification d’ancre courte, rétrocompatible), au préfixe partagé des trois domaines publics pour le Prefix Cache (Observation de soi strictement isolée) et au cache local incrémental des sessions.

## 0.3.0 — 2026.12.09 Kairos Pro

- Simplifie l’accueil avec la Capsule temporelle, la Capsule modèle et la transition « Entrer dans l’espace-temps » aux huit cadrans.
- Unifie partage et export HTML interactif détaillé dans un seul panneau et corrige l’ouverture des dossiers sous Windows, macOS et Linux.
