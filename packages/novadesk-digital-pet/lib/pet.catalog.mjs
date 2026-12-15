// novadesk-digital-pet · declarative external (攘外) catalog overlay
//
// Adds locally-owned species and evolution edges. pet.engine.mjs merges this
// registry before the upstream engine constructs its internal frozen catalog.
// The UI, CLI, hatch pool and engine share this overlay; no file in node_modules
// or shared OpenCode configuration is modified.
//
// To expand in the future, follow the standard flow:
//  1) Put the new species' frame directory (0.png..14.png) in sprites/<Name>/.
//  2) Add one entry in EXTERNAL_SPECIES with name_en, name_jp, stage, and id.
//  3) Add the corresponding entry in lib/digimon-attributes.json and lib/sprite-map.json.
//  4) Declare any new edges here (both existing->existing and existing->new).
//  5) For a brand-new Baby I species, remember to add Digiegg (0-001) -> <id>.
//  6) Update the dex-count assertions in tests/pet-server-care.test.mjs and
//     docs/research/, then run all tests, reload the plugin, and verify live state.

import ATTRIBUTES from "./digimon-attributes.json" with { type: "json" };

export const EXTERNAL_SPECIES = [
  { id: "1-032", name_en: "Leafmon", name_jp: "Leafmon", stage: 1, sprite: "Leafmon", url: "https://digimon.net/reference_en/detail.php?directory_name=leafmon" },
  { id: "3-086", name_en: "Pteromon", name_jp: "Pteromon", stage: 3, sprite: "Pteromon", url: "https://digimon.net/reference_en/detail.php?directory_name=pteromon" },
  { id: "3-087", name_en: "Espimon", name_jp: "Espimon", stage: 3, sprite: "Espimon", url: "https://digimon.net/reference_en/detail.php?directory_name=espimon" },
  { id: "3-088", name_en: "Solarmon", name_jp: "Solarmon", stage: 3, sprite: "Solarmon", url: "https://digimon.net/reference_en/detail.php?directory_name=solarmon" },
  { id: "4-153", name_en: "Galemon", name_jp: "Galemon", stage: 4, sprite: "Galemon", url: "https://digimon.net/reference_en/detail.php?directory_name=galemon" },
  { id: "4-154", name_en: "Hi-Commandramon", name_jp: "Hi-Commandramon", stage: 4, sprite: "Hi-Commandramon", url: "https://digimon.net/reference_en/detail.php?directory_name=hi-commandramon" },
  { id: "4-155", name_en: "HoverEspimon", name_jp: "HoverEspimon", stage: 4, sprite: "HoverEspimon", url: "https://digimon.net/reference_en/detail.php?directory_name=hoverespimon" },
  { id: "4-156", name_en: "Icemon", name_jp: "Icemon", stage: 4, sprite: "Icemon", url: "https://digimon.net/reference_en/detail.php?directory_name=icemon" },
  { id: "4-157", name_en: "Kyubimon", name_jp: "Kyubimon", stage: 4, sprite: "Kyubimon", url: "https://digimon.net/reference_en/detail.php?directory_name=kyubimon" },
  { id: "5-151", name_en: "GrandGalemon", name_jp: "Grand Galemon", stage: 5, sprite: "GrandGalemon", url: "https://digimon.net/reference_en/detail.php?directory_name=grandgalemon" },
  { id: "5-152", name_en: "Tankdramon", name_jp: "Tankdramon", stage: 5, sprite: "Tankdramon", url: "https://digimon.net/reference_en/detail.php?directory_name=tankdramon" },
  { id: "5-153", name_en: "Gigadramon", name_jp: "Gigadramon", stage: 5, sprite: "Gigadramon", url: "https://digimon.net/reference_en/detail.php?directory_name=gigadramon" },
  { id: "5-154", name_en: "Meteormon", name_jp: "Insekimon", stage: 5, sprite: "Meteormon", url: "https://digimon.net/reference_en/detail.php?directory_name=insekimon" },
  { id: "5-155", name_en: "Taomon", name_jp: "Taomon", stage: 5, sprite: "Taomon", url: "https://digimon.net/reference_en/detail.php?directory_name=taomon" },
  { id: "5-156", name_en: "Polarbearmon", name_jp: "Polar Bearmon", stage: 5, sprite: "Polarbearmon", url: "https://digimon.net/reference_en/detail.php?directory_name=polarbearmon" },
  { id: "6-151", name_en: "Zephagamon", name_jp: "Zephagamon", stage: 6, sprite: "Zephagamon", url: "https://digimon.net/reference_en/detail.php?directory_name=zephagamon" },
  { id: "6-152", name_en: "Imperialdramon (Dragon Mode)", name_jp: "Imperialdramon: Dragon Mode", stage: 6, sprite: "Imperialdramon (Dragon Mode)", url: "https://digimon.net/reference_en/detail.php?directory_name=imperialdramon" },
  { id: "6-153", name_en: "Sakuyamon", name_jp: "Sakuyamon", stage: 6, sprite: "Sakuyamon", url: "https://digimon.net/reference_en/detail.php?directory_name=sakuyamon" },
  { id: "6-154", name_en: "Hydramon", name_jp: "Hydramon", stage: 6, sprite: "Hydramon", url: "https://digimon.net/reference_en/detail.php?directory_name=hydramon" },
  { id: "7-046", name_en: "Cernumon", name_jp: "Cernumon", stage: 7, sprite: "Cernumon", url: "https://digimon.net/reference_en/detail.php?directory_name=cerunumon" },
  // Wave 2: Ghost Game / Seekers / Liberator / D-Brigade complete hybrid chains (+38 -> 708)
  { id: "1-033", name_en: "Curimon", name_jp: "Curimon", stage: 1, sprite: "Curimon", url: "https://digimon.net/reference_en/detail.php?directory_name=curimon" },
  { id: "2-038", name_en: "Gurimon", name_jp: "Gurimon", stage: 2, sprite: "Gurimon", url: "https://digimon.net/reference_en/detail.php?directory_name=gurimon" },
  { id: "3-089", name_en: "Gammamon", name_jp: "Gammamon", stage: 3, sprite: "Gammamon", url: "https://digimon.net/reference_en/detail.php?directory_name=gammamon" },
  { id: "4-158", name_en: "BetelGammamon", name_jp: "BetelGammamon", stage: 4, sprite: "BetelGammamon", url: "https://digimon.net/reference_en/detail.php?directory_name=betelgammamon" },
  { id: "5-157", name_en: "Canoweissmon", name_jp: "Canoweissmon", stage: 5, sprite: "Canoweissmon", url: "https://digimon.net/reference_en/detail.php?directory_name=canoweissmon" },
  { id: "6-155", name_en: "Siriusmon", name_jp: "Siriusmon", stage: 6, sprite: "Siriusmon", url: "https://digimon.net/reference_en/detail.php?directory_name=siriusmon" },
  { id: "4-159", name_en: "GulusGammamon", name_jp: "GulusGammamon", stage: 4, sprite: "GulusGammamon", url: "https://digimon.net/reference_en/detail.php?directory_name=gulusgammamon" },
  { id: "5-158", name_en: "Regulusmon", name_jp: "Regulusmon", stage: 5, sprite: "Regulusmon", url: "https://digimon.net/reference_en/detail.php?directory_name=regulusmon" },
  { id: "6-156", name_en: "Arcturusmon", name_jp: "Arcturusmon", stage: 6, sprite: "Arcturusmon", url: "https://digimon.net/reference_en/detail.php?directory_name=arcturusmon" },
  { id: "7-047", name_en: "Proximamon", name_jp: "Proximamon", stage: 7, sprite: "Proximamon", url: "https://digimon.net/reference_en/detail.php?directory_name=proximamon" },
  { id: "3-090", name_en: "Jellymon", name_jp: "Jellymon", stage: 3, sprite: "Jellymon", url: "https://digimon.net/reference_en/detail.php?directory_name=jellymon" },
  { id: "4-160", name_en: "TeslaJellymon", name_jp: "TeslaJellymon", stage: 4, sprite: "TeslaJellymon", url: "https://digimon.net/reference_en/detail.php?directory_name=teslajellymon" },
  { id: "5-159", name_en: "Thetismon", name_jp: "Thetismon", stage: 5, sprite: "Thetismon", url: "https://digimon.net/reference_en/detail.php?directory_name=thetismon" },
  { id: "6-157", name_en: "Amphimon", name_jp: "Amphimon", stage: 6, sprite: "Amphimon", url: "https://digimon.net/reference_en/detail.php?directory_name=amphimon" },
  { id: "3-091", name_en: "Angoramon", name_jp: "Angoramon", stage: 3, sprite: "Angoramon", url: "https://digimon.net/reference_en/detail.php?directory_name=angoramon" },
  { id: "4-161", name_en: "SymbareAngoramon", name_jp: "SymbareAngoramon", stage: 4, sprite: "SymbareAngoramon", url: "https://digimon.net/reference_en/detail.php?directory_name=symbareangoramon" },
  { id: "5-160", name_en: "Lamortmon", name_jp: "Lamortmon", stage: 5, sprite: "Lamortmon", url: "https://digimon.net/reference_en/detail.php?directory_name=lamortmon" },
  { id: "6-158", name_en: "Diarbbitmon", name_jp: "Diarbbitmon", stage: 6, sprite: "Diarbbitmon", url: "https://digimon.net/reference_en/detail.php?directory_name=diarbbitmon" },
  { id: "2-039", name_en: "Bowmon", name_jp: "Bowmon", stage: 2, sprite: "Bowmon", url: "https://digimon.net/reference_en/detail.php?directory_name=bowmon" },
  { id: "3-092", name_en: "Loogamon", name_jp: "Loogamon", stage: 3, sprite: "Loogamon", url: "https://digimon.net/reference_en/detail.php?directory_name=loogamon" },
  { id: "4-162", name_en: "Loogarmon", name_jp: "Loogarmon", stage: 4, sprite: "Loogarmon", url: "https://digimon.net/reference_en/detail.php?directory_name=loogarmon" },
  { id: "5-161", name_en: "Soloogarmon", name_jp: "Soloogarmon", stage: 5, sprite: "Soloogarmon", url: "https://digimon.net/reference_en/detail.php?directory_name=soloogarmon" },
  { id: "6-159", name_en: "Fenriloogamon", name_jp: "Fenriloogamon", stage: 6, sprite: "Fenriloogamon", url: "https://digimon.net/reference_en/detail.php?directory_name=fenriloogamon" },
  { id: "7-048", name_en: "Fenriloogamon: Takemikazuchi", name_jp: "Fenriloogamon: Takemikazuchi", stage: 7, sprite: "Fenriloogamon_ Takemikazuchi", url: "https://digimon.net/reference_en/detail.php?directory_name=fenriloogamon_takemikazuchi" },
  { id: "3-093", name_en: "Shoemon", name_jp: "Shoemon", stage: 3, sprite: "Shoemon", url: "https://digimon.net/reference_en/detail.php?directory_name=shoemon" },
  { id: "4-163", name_en: "ShoeShoemon", name_jp: "ShoeShoemon", stage: 4, sprite: "ShoeShoemon", url: "https://digimon.net/reference_en/detail.php?directory_name=shoeshoemon" },
  { id: "5-162", name_en: "Chaperomon", name_jp: "Chaperomon", stage: 5, sprite: "Chaperomon", url: "https://digimon.net/reference_en/detail.php?directory_name=chaperomon" },
  { id: "6-160", name_en: "Cendrillmon", name_jp: "Cendrillmon", stage: 6, sprite: "Cendrillmon", url: "https://digimon.net/reference_en/detail.php?directory_name=cendrillmon" },
  { id: "7-049", name_en: "Nyabootmon", name_jp: "Nyabootmon", stage: 7, sprite: "Nyabootmon", url: "https://digimon.net/reference_en/detail.php?directory_name=nyabootmon" },
  { id: "7-050", name_en: "Vortexdramon", name_jp: "Vortexdramon", stage: 7, sprite: "Vortexdramon", url: "https://digimon.net/reference_en/detail.php?directory_name=vortexdramon" },
  { id: "6-161", name_en: "Skadimon", name_jp: "Skadimon", stage: 6, sprite: "Skadimon", url: "https://digimon.net/reference_en/detail.php?directory_name=skadimon" },
  { id: "3-094", name_en: "Commandramon", name_jp: "Commandramon", stage: 3, sprite: "Commandramon", url: "https://digimon.net/reference_en/detail.php?directory_name=commandramon" },
  { id: "4-164", name_en: "Sealsdramon", name_jp: "Sealsdramon", stage: 4, sprite: "Sealsdramon", url: "https://digimon.net/reference_en/detail.php?directory_name=sealsdramon" },
  { id: "6-162", name_en: "Brigadramon", name_jp: "Brigadramon", stage: 6, sprite: "Brigadramon", url: "https://digimon.net/reference_en/detail.php?directory_name=brigadramon" },
  { id: "4-165", name_en: "Landramon", name_jp: "Landramon", stage: 4, sprite: "Landramon", url: "https://digimon.net/reference_en/detail.php?directory_name=landramon" },
  { id: "5-163", name_en: "Proganomon", name_jp: "Proganomon", stage: 5, sprite: "Proganomon", url: "https://digimon.net/reference_en/detail.php?directory_name=proganomon" },
  { id: "6-163", name_en: "Pyramidimon", name_jp: "Pyramidimon", stage: 6, sprite: "Pyramidimon", url: "https://digimon.net/reference_en/detail.php?directory_name=pyramidimon" },
  { id: "7-051", name_en: "Magneticdramon", name_jp: "Magneticdramon", stage: 7, sprite: "Magneticdramon", url: "https://digimon.net/reference_en/detail.php?directory_name=magneticdramon" },
  // Wave 3: Complete Frontier / Seekers / Liberator / Olympos XII / World 3 / Death-X / Oriental Myth (+114 -> 822)
  { id: "1-034", name_en: "Yolkmon", name_jp: "Yolkmon", stage: 1, sprite: "Yolkmon", url: "https://digi-api.com/api/v1/digimon/1457" },
  { id: "2-040", name_en: "Fluffymon", name_jp: "Fluffymon", stage: 2, sprite: "Fluffymon", url: "https://digi-api.com/api/v1/digimon/1454" },
  { id: "1-035", name_en: "Puyomon", name_jp: "Puyomon", stage: 1, sprite: "Puyomon", url: "https://digi-api.com/api/v1/digimon/1385" },
  { id: "2-041", name_en: "Puyoyomon", name_jp: "Puyoyomon", stage: 2, sprite: "Puyoyomon", url: "https://digi-api.com/api/v1/digimon/1386" },
  { id: "1-036", name_en: "Pusumon", name_jp: "Pusumon", stage: 1, sprite: "Pusumon", url: "https://digi-api.com/api/v1/digimon/1242" },
  { id: "2-042", name_en: "Pusurimon", name_jp: "Pusurimon", stage: 2, sprite: "Pusurimon", url: "https://digi-api.com/api/v1/digimon/1243" },
  { id: "1-037", name_en: "Paomon", name_jp: "Paomon", stage: 1, sprite: "Paomon", url: "https://digi-api.com/api/v1/digimon/458" },
  { id: "2-043", name_en: "Xiaomon", name_jp: "Xiaomon", stage: 2, sprite: "Xiaomon", url: "https://digi-api.com/api/v1/digimon/455" },
  { id: "4-166", name_en: "Exermon", name_jp: "Exermon", stage: 4, sprite: "Exermon", url: "https://digi-api.com/api/v1/digimon/1319" },
  { id: "4-167", name_en: "Runnermon", name_jp: "Runnermon", stage: 4, sprite: "Runnermon", url: "https://digi-api.com/api/v1/digimon/1348" },
  { id: "4-168", name_en: "Namakemon", name_jp: "Namakemon", stage: 4, sprite: "Namakemon", url: "https://digi-api.com/api/v1/digimon/1332" },
  { id: "5-164", name_en: "Pistmon", name_jp: "Pistmon", stage: 5, sprite: "Pistmon", url: "https://digi-api.com/api/v1/digimon/1383" },
  { id: "5-165", name_en: "Climbmon", name_jp: "Climbmon", stage: 5, sprite: "Climbmon", url: "https://digi-api.com/api/v1/digimon/1366" },
  { id: "5-166", name_en: "Shootmon", name_jp: "Shootmon", stage: 5, sprite: "Shootmon", url: "https://digi-api.com/api/v1/digimon/1390" },
  { id: "5-167", name_en: "Tempomon", name_jp: "Tempomon", stage: 5, sprite: "Tempomon", url: "https://digi-api.com/api/v1/digimon/1377" },
  { id: "5-168", name_en: "Divemon", name_jp: "Divemon", stage: 5, sprite: "Divemon", url: "https://digi-api.com/api/v1/digimon/1368" },
  { id: "6-164", name_en: "Achillesmon", name_jp: "Achillesmon", stage: 6, sprite: "Achillesmon", url: "https://digi-api.com/api/v1/digimon/1358" },
  { id: "6-165", name_en: "Shivamon", name_jp: "Shivamon", stage: 6, sprite: "Shivamon", url: "https://digi-api.com/api/v1/digimon/1389" },
  { id: "6-166", name_en: "Shroudmon", name_jp: "Shroudmon", stage: 6, sprite: "Shroudmon", url: "https://digi-api.com/api/v1/digimon/1391" },
  { id: "3-095", name_en: "Elizamon", name_jp: "Elizamon", stage: 3, sprite: "Elizamon", url: "https://digi-api.com/api/v1/digimon/1476" },
  { id: "4-169", name_en: "Dimetromon", name_jp: "Dimetromon", stage: 4, sprite: "Dimetromon", url: "https://digi-api.com/api/v1/digimon/1474" },
  { id: "5-169", name_en: "Lamiamon", name_jp: "Lamiamon", stage: 5, sprite: "Lamiamon", url: "https://digi-api.com/api/v1/digimon/1469" },
  { id: "6-167", name_en: "Medusamon", name_jp: "Medusamon", stage: 6, sprite: "Medusamon", url: "https://digi-api.com/api/v1/digimon/1482" },
  { id: "4-170", name_en: "Punkmon", name_jp: "Punkmon", stage: 4, sprite: "Punkmon", url: "https://digi-api.com/api/v1/digimon/1484" },
  { id: "5-170", name_en: "Loudmon", name_jp: "Loudmon", stage: 5, sprite: "Loudmon", url: "https://digi-api.com/api/v1/digimon/1479" },
  { id: "6-168", name_en: "HeavyMetaldramon", name_jp: "Heavy Metaldramon", stage: 6, sprite: "HeavyMetaldramon", url: "https://digi-api.com/api/v1/digimon/1466" },
  { id: "5-171", name_en: "MarineBullmon", name_jp: "Marin Bullmon", stage: 5, sprite: "MarineBullmon", url: "https://digi-api.com/api/v1/digimon/1481" },
  { id: "6-169", name_en: "Ryugumon", name_jp: "Ryugumon", stage: 6, sprite: "Ryugumon", url: "https://digi-api.com/api/v1/digimon/1461" },
  { id: "6-170", name_en: "Necromon", name_jp: "Necromon", stage: 6, sprite: "Necromon", url: "https://digi-api.com/api/v1/digimon/1487" },
  { id: "5-172", name_en: "Oblivimon", name_jp: "Oblivimon", stage: 5, sprite: "Oblivimon", url: "https://digi-api.com/api/v1/digimon/1471" },
  { id: "6-171", name_en: "Invisimon", name_jp: "Invisimon", stage: 6, sprite: "Invisimon", url: "https://digi-api.com/api/v1/digimon/1467" },
  { id: "5-173", name_en: "Cargodramon", name_jp: "Cargodramon", stage: 5, sprite: "Cargodramon", url: "https://digi-api.com/api/v1/digimon/1434" },
  { id: "5-174", name_en: "Helloogarmon", name_jp: "Helloogarmon", stage: 5, sprite: "Helloogarmon", url: "https://digi-api.com/api/v1/digimon/1449" },
  { id: "4-171", name_en: "KausGammamon", name_jp: "Kaus Gammamon", stage: 4, sprite: "KausGammamon", url: "https://digi-api.com/api/v1/digimon/1398" },
  { id: "4-172", name_en: "WezenGammamon", name_jp: "Wezen Gammamon", stage: 4, sprite: "WezenGammamon", url: "https://digi-api.com/api/v1/digimon/1382" },
  { id: "7-052", name_en: "Quantumon", name_jp: "Quantumon", stage: 7, sprite: "Quantumon", url: "https://digi-api.com/api/v1/digimon/1447" },
  { id: "5-175", name_en: "Ajatarmon", name_jp: "Ajatarmon", stage: 5, sprite: "Ajatarmon", url: "https://digi-api.com/api/v1/digimon/1359" },
  { id: "6-172", name_en: "BloomLordmon", name_jp: "Bloom Lordmon", stage: 6, sprite: "BloomLordmon", url: "https://digi-api.com/api/v1/digimon/1363" },
  { id: "7-053", name_en: "Tlalocmon", name_jp: "Tlalocmon", stage: 7, sprite: "Tlalocmon", url: "https://digi-api.com/api/v1/digimon/1445" },
  { id: "6-173", name_en: "Dinomon", name_jp: "Dinomon", stage: 6, sprite: "Dinomon", url: "https://digi-api.com/api/v1/digimon/1475" },
  { id: "6-174", name_en: "FrosVelgrmon", name_jp: "Fros Velgrmon", stage: 6, sprite: "FrosVelgrmon", url: "https://digi-api.com/api/v1/digimon/1369" },
  { id: "5-176", name_en: "Frozomon", name_jp: "Frozomon", stage: 5, sprite: "Frozomon", url: "https://digi-api.com/api/v1/digimon/1370" },
  { id: "1-038", name_en: "Pupumon", name_jp: "Pupumon", stage: 1, sprite: "Pupumon", url: "https://digi-api.com/api/v1/digimon/710" },
  { id: "2-044", name_en: "Puroromon", name_jp: "Puroromon", stage: 2, sprite: "Puroromon", url: "https://digi-api.com/api/v1/digimon/711" },
  { id: "3-096", name_en: "FanBeemon", name_jp: "Funbeemon", stage: 3, sprite: "FanBeemon", url: "https://digi-api.com/api/v1/digimon/662" },
  { id: "4-173", name_en: "Waspmon", name_jp: "Waspmon", stage: 4, sprite: "Waspmon", url: "https://digi-api.com/api/v1/digimon/704" },
  { id: "4-174", name_en: "ForgeBeemon", name_jp: "Forgebeemon", stage: 4, sprite: "ForgeBeemon", url: "https://digi-api.com/api/v1/digimon/1465" },
  { id: "5-177", name_en: "Vespamon", name_jp: "Vespamon", stage: 5, sprite: "Vespamon", url: "https://digi-api.com/api/v1/digimon/1464" },
  { id: "6-175", name_en: "QueenBeemon", name_jp: "Queenbeemon", stage: 6, sprite: "QueenBeemon", url: "https://digi-api.com/api/v1/digimon/1486" },
  { id: "1-039", name_en: "Popomon", name_jp: "Popomon", stage: 1, sprite: "Popomon", url: "https://digi-api.com/api/v1/digimon/788" },
  { id: "2-045", name_en: "Frimon", name_jp: "Frimon", stage: 2, sprite: "Frimon", url: "https://digi-api.com/api/v1/digimon/765" },
  { id: "3-097", name_en: "Liollmon", name_jp: "Liollmon", stage: 3, sprite: "Liollmon", url: "https://digi-api.com/api/v1/digimon/767" },
  { id: "4-175", name_en: "Liamon", name_jp: "Liamon", stage: 4, sprite: "Liamon", url: "https://digi-api.com/api/v1/digimon/766" },
  { id: "3-098", name_en: "Bearmon", name_jp: "Bearmon", stage: 3, sprite: "Bearmon", url: "https://digi-api.com/api/v1/digimon/508" },
  { id: "4-176", name_en: "Gryzmon", name_jp: "Gryzmon", stage: 4, sprite: "Gryzmon", url: "https://digi-api.com/api/v1/digimon/616" },
  { id: "5-178", name_en: "GrapLeomon", name_jp: "Grappu Leomon", stage: 5, sprite: "GrapLeomon", url: "https://digi-api.com/api/v1/digimon/474" },
  { id: "6-176", name_en: "Marsmon", name_jp: "Marsmon", stage: 6, sprite: "Marsmon", url: "https://digi-api.com/api/v1/digimon/560" },
  { id: "6-177", name_en: "Callismon", name_jp: "Callismon", stage: 6, sprite: "Callismon", url: "https://digi-api.com/api/v1/digimon/525" },
  { id: "3-099", name_en: "Kotemon", name_jp: "Kotemon", stage: 3, sprite: "Kotemon", url: "https://digi-api.com/api/v1/digimon/631" },
  { id: "4-177", name_en: "Dinohumon", name_jp: "Dinohumon", stage: 4, sprite: "Dinohumon", url: "https://digi-api.com/api/v1/digimon/541" },
  { id: "5-179", name_en: "Kyukimon", name_jp: "Kyukimon", stage: 5, sprite: "Kyukimon", url: "https://digi-api.com/api/v1/digimon/633" },
  { id: "3-100", name_en: "Koemon", name_jp: "Koemon", stage: 3, sprite: "Koemon", url: "https://digi-api.com/api/v1/digimon/630" },
  { id: "5-180", name_en: "Assaultmon", name_jp: "Assaultmon", stage: 5, sprite: "Assaultmon", url: "https://digi-api.com/api/v1/digimon/506" },
  { id: "6-178", name_en: "Cannondramon", name_jp: "Cannondramon", stage: 6, sprite: "Cannondramon", url: "https://digi-api.com/api/v1/digimon/526" },
  { id: "4-178", name_en: "Seasarmon", name_jp: "Siesamon", stage: 4, sprite: "Seasarmon", url: "https://digi-api.com/api/v1/digimon/470" },
  { id: "3-101", name_en: "Hyokomon", name_jp: "Hyokomon", stage: 3, sprite: "Hyokomon", url: "https://digi-api.com/api/v1/digimon/1012" },
  { id: "4-179", name_en: "Buraimon", name_jp: "Buraimon", stage: 4, sprite: "Buraimon", url: "https://digi-api.com/api/v1/digimon/928" },
  { id: "5-181", name_en: "Butenmon", name_jp: "Butenmon", stage: 5, sprite: "Butenmon", url: "https://digi-api.com/api/v1/digimon/929" },
  { id: "6-179", name_en: "Chronomon Holy Mode", name_jp: "Chronomon Holy Mode", stage: 6, sprite: "Chronomon Holy Mode", url: "https://digi-api.com/api/v1/digimon/819" },
  { id: "7-054", name_en: "Chronomon Destroy Mode", name_jp: "Chronomon Destroy Mode", stage: 7, sprite: "Chronomon Destroy Mode", url: "https://digi-api.com/api/v1/digimon/818" },
  { id: "4-180", name_en: "DexDorugamon", name_jp: "Death-X-DORUgamon", stage: 4, sprite: "DexDorugamon", url: "https://digi-api.com/api/v1/digimon/644" },
  { id: "5-182", name_en: "DexDoruGreymon", name_jp: "Death-X-DORUguremon", stage: 5, sprite: "DexDoruGreymon", url: "https://digi-api.com/api/v1/digimon/646" },
  { id: "6-180", name_en: "DexDorugoramon", name_jp: "Death-X-DORUgoramon", stage: 6, sprite: "DexDorugoramon", url: "https://digi-api.com/api/v1/digimon/645" },
  { id: "7-055", name_en: "Death-X-mon", name_jp: "Death-X-mon", stage: 7, sprite: "Death-X-mon", url: "https://digi-api.com/api/v1/digimon/647" },
  { id: "3-102", name_en: "Flamon", name_jp: "Flamon", stage: 3, sprite: "Flamon", url: "https://digi-api.com/api/v1/digimon/550" },
  { id: "3-103", name_en: "Strabimon", name_jp: "Strabimon", stage: 3, sprite: "Strabimon", url: "https://digi-api.com/api/v1/digimon/574" },
  { id: "4-181", name_en: "Kazemon", name_jp: "Fairimon", stage: 4, sprite: "Kazemon", url: "https://digi-api.com/api/v1/digimon/547" },
  { id: "5-183", name_en: "Zephyrmon", name_jp: "Shutumon", stage: 5, sprite: "Zephyrmon", url: "https://digi-api.com/api/v1/digimon/610" },
  { id: "5-184", name_en: "JetSilphymon", name_jp: "Jet Silphymon", stage: 5, sprite: "JetSilphymon", url: "https://digi-api.com/api/v1/digimon/621" },
  { id: "4-182", name_en: "Beetlemon", name_jp: "Blitzmon", stage: 4, sprite: "Beetlemon", url: "https://digi-api.com/api/v1/digimon/516" },
  { id: "5-185", name_en: "MetalKabuterimon", name_jp: "Bolgmon", stage: 5, sprite: "MetalKabuterimon", url: "https://digi-api.com/api/v1/digimon/519" },
  { id: "5-186", name_en: "RhinoKabuterimon", name_jp: "Rhino Kabuterimon", stage: 5, sprite: "RhinoKabuterimon", url: "https://digi-api.com/api/v1/digimon/607" },
  { id: "4-183", name_en: "Loweemon", name_jp: "L\u00f6wemon", stage: 4, sprite: "Loweemon", url: "https://digi-api.com/api/v1/digimon/555" },
  { id: "6-181", name_en: "Minervamon", name_jp: "Minervamon", stage: 6, sprite: "Minervamon", url: "https://digi-api.com/api/v1/digimon/772" },
  { id: "6-182", name_en: "Mervamon", name_jp: "Mervamon", stage: 6, sprite: "Mervamon", url: "https://digi-api.com/api/v1/digimon/1054" },
  { id: "6-183", name_en: "Merukimon", name_jp: "Mercurymon", stage: 6, sprite: "Merukimon", url: "https://digi-api.com/api/v1/digimon/770" },
  { id: "6-184", name_en: "Venusmon", name_jp: "Venusmon", stage: 6, sprite: "Venusmon", url: "https://digi-api.com/api/v1/digimon/1073" },
  { id: "6-185", name_en: "Ceresmon", name_jp: "Ceresmon", stage: 6, sprite: "Ceresmon", url: "https://digi-api.com/api/v1/digimon/1166" },
  { id: "6-186", name_en: "Junomon", name_jp: "Junomon", stage: 6, sprite: "Junomon", url: "https://digi-api.com/api/v1/digimon/1188" },
  { id: "7-056", name_en: "Junomon: Hysteric Mode", name_jp: "Junomon(Hysteric Mode)", stage: 7, sprite: "Junomon_ Hysteric Mode", url: "https://digi-api.com/api/v1/digimon/1189" },
  { id: "6-187", name_en: "Neptunemon", name_jp: "Neptunemon", stage: 6, sprite: "Neptunemon", url: "https://digi-api.com/api/v1/digimon/774" },
  { id: "6-188", name_en: "Bacchusmon", name_jp: "Bacchusmon", stage: 6, sprite: "Bacchusmon", url: "https://digi-api.com/api/v1/digimon/1163" },
  { id: "6-189", name_en: "Plutomon", name_jp: "Plutomon", stage: 6, sprite: "Plutomon", url: "https://digi-api.com/api/v1/digimon/1170" },
  { id: "7-057", name_en: "Plutomon (Fusion)", name_jp: "Plutomon (Fusion)", stage: 7, sprite: "Plutomon (Fusion)", url: "https://digi-api.com/api/v1/digimon/1418" },
  { id: "6-190", name_en: "BeelStarmon", name_jp: "Beel Starmon", stage: 6, sprite: "BeelStarmon", url: "https://digi-api.com/api/v1/digimon/1164" },
  { id: "6-191", name_en: "MagnaKidmon", name_jp: "Magna Kidmon", stage: 6, sprite: "MagnaKidmon", url: "https://digi-api.com/api/v1/digimon/1168" },
  { id: "6-192", name_en: "AvengeKidmon", name_jp: "Avenge Kidmon", stage: 6, sprite: "AvengeKidmon", url: "https://digi-api.com/api/v1/digimon/1162" },
  { id: "6-193", name_en: "Dominimon", name_jp: "Dominimon", stage: 6, sprite: "Dominimon", url: "https://digi-api.com/api/v1/digimon/542" },
  { id: "3-104", name_en: "Luxmon", name_jp: "Luxmon", stage: 3, sprite: "Luxmon", url: "https://digi-api.com/api/v1/digimon/1442" },
  { id: "5-187", name_en: "ArkhaiAngemon", name_jp: "Arkhai Angemon", stage: 5, sprite: "ArkhaiAngemon", url: "https://digi-api.com/api/v1/digimon/1430" },
  { id: "6-194", name_en: "LovelyAngemon", name_jp: "Lovely Angemon", stage: 6, sprite: "LovelyAngemon", url: "https://digi-api.com/api/v1/digimon/1374" },
  { id: "6-195", name_en: "Mitamamon", name_jp: "Mitamamon", stage: 6, sprite: "Mitamamon", url: "https://digi-api.com/api/v1/digimon/1330" },
  { id: "7-058", name_en: "Fanglongmon: Ruin Mode", name_jp: "Huanglongmon(Ruin Mode)", stage: 7, sprite: "Fanglongmon_ Ruin Mode", url: "https://digi-api.com/api/v1/digimon/1428" },
  { id: "7-059", name_en: "Chaosmon: Valdur Arm", name_jp: "Chaosmon(Valdur Arm)", stage: 7, sprite: "Chaosmon_ Valdur Arm", url: "https://digi-api.com/api/v1/digimon/930" },
  { id: "7-060", name_en: "Omnimon Zwart Defeat", name_jp: "Omegamon Zwart Defeat", stage: 7, sprite: "Omnimon Zwart Defeat", url: "https://digi-api.com/api/v1/digimon/1197" },
  { id: "7-061", name_en: "Omnimon Alter-B", name_jp: "Omegamon Alter-B", stage: 7, sprite: "Omnimon Alter-B", url: "https://digi-api.com/api/v1/digimon/1196" },
  { id: "7-062", name_en: "Abbadomon Core", name_jp: "Abbadomon Core", stage: 7, sprite: "Abbadomon Core", url: "https://digi-api.com/api/v1/digimon/1357" },
  { id: "5-188", name_en: "Huankunmon", name_jp: "Huankunmon", stage: 5, sprite: "Huankunmon", url: "https://digi-api.com/api/v1/digimon/1429" },
  { id: "6-196", name_en: "Xiangpengmon", name_jp: "Xiangpengmon", stage: 6, sprite: "Xiangpengmon", url: "https://digi-api.com/api/v1/digimon/1414" },
  { id: "6-197", name_en: "Erlangmon", name_jp: "Erlangmon", stage: 6, sprite: "Erlangmon", url: "https://digi-api.com/api/v1/digimon/1453" },
  { id: "7-063", name_en: "Erlangmon: Blast Mode", name_jp: "Erlangmon(Blast Mode)", stage: 7, sprite: "Erlangmon_ Blast Mode", url: "https://digi-api.com/api/v1/digimon/1477" },
  { id: "6-198", name_en: "Nezhamon", name_jp: "Nezhamon", stage: 6, sprite: "Nezhamon", url: "https://digi-api.com/api/v1/digimon/1470" },
  { id: "7-064", name_en: "Nezhamon: Crimson Mode", name_jp: "Nezhamon(Crimson Mode)", stage: 7, sprite: "Nezhamon_ Crimson Mode", url: "https://digi-api.com/api/v1/digimon/1488" },
  { id: "7-065", name_en: "Omnimon Zwart", name_jp: "Omegamon Zwart", stage: 7, sprite: "Omnimon Zwart", url: "https://digi-api.com/api/v1/digimon/961" },
  // Wave 4: Olympos XII Jupiter / Xros Wars / New Century Shambhala / 02 Ukkomon (+56 -> 878)
  { id: "1-040", name_en: "Pafumon", name_jp: "Pafumon", stage: 1, sprite: "Pafumon", url: "https://digi-api.com/api/v1/digimon/775" },
  { id: "2-046", name_en: "Kyaromon", name_jp: "Kyaromon", stage: 2, sprite: "Kyaromon", url: "https://digi-api.com/api/v1/digimon/798" },
  { id: "4-184", name_en: "Aegiomon", name_jp: "Aegiomon", stage: 4, sprite: "Aegiomon", url: "https://digi-api.com/api/v1/digimon/1161" },
  { id: "5-189", name_en: "Aegiochusmon", name_jp: "Aegiochusmon", stage: 5, sprite: "Aegiochusmon", url: "https://digi-api.com/api/v1/digimon/1158" },
  { id: "5-190", name_en: "Aegiochusmon: Dark", name_jp: "Aegiochusmon(Dark)", stage: 5, sprite: "Aegiochusmon_ Dark", url: "https://digi-api.com/api/v1/digimon/1177" },
  { id: "5-191", name_en: "Aegiochusmon: Blue", name_jp: "Aegiochusmon(Blue)", stage: 5, sprite: "Aegiochusmon_ Blue", url: "https://digi-api.com/api/v1/digimon/1159" },
  { id: "5-192", name_en: "Aegiochusmon: Green", name_jp: "Aegiochusmon(Green)", stage: 5, sprite: "Aegiochusmon_ Green", url: "https://digi-api.com/api/v1/digimon/1160" },
  { id: "5-193", name_en: "Aegiochusmon: Holy", name_jp: "Aegiochusmon(Holy)", stage: 5, sprite: "Aegiochusmon_ Holy", url: "https://digi-api.com/api/v1/digimon/1178" },
  { id: "6-199", name_en: "Jupitermon", name_jp: "Jupitermon", stage: 6, sprite: "Jupitermon", url: "https://digi-api.com/api/v1/digimon/1175" },
  { id: "7-066", name_en: "Jupitermon: Wrath Mode", name_jp: "Jupitermon(Wrath Mode)", stage: 7, sprite: "Jupitermon_ Wrath Mode", url: "https://digi-api.com/api/v1/digimon/1190" },
  { id: "5-194", name_en: "OmegaShoutmon", name_jp: "Omega Shoutmon", stage: 5, sprite: "OmegaShoutmon", url: "https://digi-api.com/api/v1/digimon/1064" },
  { id: "6-200", name_en: "Shoutmon DX", name_jp: "Shoutmon DX", stage: 6, sprite: "Shoutmon DX", url: "https://digi-api.com/api/v1/digimon/1102" },
  { id: "6-201", name_en: "Shoutmon X7", name_jp: "Shoutmon X7", stage: 6, sprite: "Shoutmon X7", url: "https://digi-api.com/api/v1/digimon/1108" },
  { id: "7-067", name_en: "Shoutmon X7: Superior Mode", name_jp: "Shoutmon X7(Superior Mode)", stage: 7, sprite: "Shoutmon X7_ Superior Mode", url: "https://digi-api.com/api/v1/digimon/1109" },
  { id: "3-105", name_en: "Gumdramon", name_jp: "Gumdramon", stage: 3, sprite: "Gumdramon", url: "https://digi-api.com/api/v1/digimon/1123" },
  { id: "6-202", name_en: "Arresterdramon: Superior Mode", name_jp: "Arresterdramon(Superior Mode)", stage: 6, sprite: "Arresterdramon_ Superior Mode", url: "https://digi-api.com/api/v1/digimon/1132" },
  { id: "3-106", name_en: "Cutemon", name_jp: "Cutemon", stage: 3, sprite: "Cutemon", url: "https://digi-api.com/api/v1/digimon/934" },
  { id: "3-107", name_en: "Spadamon", name_jp: "Spadamon", stage: 3, sprite: "Spadamon", url: "https://digi-api.com/api/v1/digimon/966" },
  { id: "4-185", name_en: "Ballistamon", name_jp: "Ballistamon", stage: 4, sprite: "Ballistamon", url: "https://digi-api.com/api/v1/digimon/920" },
  { id: "4-186", name_en: "Dorulumon", name_jp: "Dorulumon", stage: 4, sprite: "Dorulumon", url: "https://digi-api.com/api/v1/digimon/943" },
  { id: "4-187", name_en: "Sparrowmon", name_jp: "Sparrowmon", stage: 4, sprite: "Sparrowmon", url: "https://digi-api.com/api/v1/digimon/967" },
  { id: "3-108", name_en: "Gaossmon", name_jp: "Gaossmon", stage: 3, sprite: "Gaossmon", url: "https://digi-api.com/api/v1/digimon/945" },
  { id: "4-188", name_en: "Greymon (2010)", name_jp: "Greymon (2010 Anime Version)", stage: 4, sprite: "Greymon (2010)", url: "https://digi-api.com/api/v1/digimon/1006" },
  { id: "4-189", name_en: "MailBirdramon", name_jp: "Mail Birdramon", stage: 4, sprite: "MailBirdramon", url: "https://digi-api.com/api/v1/digimon/951" },
  { id: "5-195", name_en: "MetalGreymon (2010)", name_jp: "Metal Greymon (2010 Anime Version)", stage: 5, sprite: "MetalGreymon (2010)", url: "https://digi-api.com/api/v1/digimon/955" },
  { id: "6-203", name_en: "ZekeGreymon", name_jp: "Zeke Greymon", stage: 6, sprite: "ZekeGreymon", url: "https://digi-api.com/api/v1/digimon/1086" },
  { id: "5-196", name_en: "Deckerdramon", name_jp: "Deckerdramon", stage: 5, sprite: "Deckerdramon", url: "https://digi-api.com/api/v1/digimon/940" },
  { id: "5-197", name_en: "Cyberdramon (2010)", name_jp: "Cyberdramon (2010 Anime Version)", stage: 5, sprite: "Cyberdramon (2010)", url: "https://digi-api.com/api/v1/digimon/935" },
  { id: "4-190", name_en: "SkullKnightmon", name_jp: "Skull Knightmon", stage: 4, sprite: "SkullKnightmon", url: "https://digi-api.com/api/v1/digimon/1001" },
  { id: "5-198", name_en: "Tuwarmon", name_jp: "Tuwarmon", stage: 5, sprite: "Tuwarmon", url: "https://digi-api.com/api/v1/digimon/1072" },
  { id: "6-204", name_en: "Tactimon", name_jp: "Tactimon", stage: 6, sprite: "Tactimon", url: "https://digi-api.com/api/v1/digimon/971" },
  { id: "6-205", name_en: "Blastmon", name_jp: "Blastmon", stage: 6, sprite: "Blastmon", url: "https://digi-api.com/api/v1/digimon/926" },
  { id: "3-109", name_en: "Ukkomon", name_jp: "Ukkomon", stage: 3, sprite: "Ukkomon", url: "https://digi-api.com/api/v1/digimon/1380" },
  { id: "7-068", name_en: "BigUkkomon", name_jp: "Big Ukkomon", stage: 7, sprite: "BigUkkomon", url: "https://digi-api.com/api/v1/digimon/1431" },
  { id: "2-047", name_en: "Pinamon", name_jp: "Pinamon", stage: 2, sprite: "Pinamon", url: "https://digi-api.com/api/v1/digimon/787" },
  { id: "5-199", name_en: "Vulturemon", name_jp: "Vulturemon", stage: 5, sprite: "Vulturemon", url: "https://digi-api.com/api/v1/digimon/1381" },
  { id: "5-200", name_en: "Ghilliedhumon", name_jp: "Ghilliedhumon", stage: 5, sprite: "Ghilliedhumon", url: "https://digi-api.com/api/v1/digimon/1424" },
  { id: "4-191", name_en: "Chamblemon", name_jp: "Chamblemon", stage: 4, sprite: "Chamblemon", url: "https://digi-api.com/api/v1/digimon/1405" },
  { id: "5-201", name_en: "Oleamon", name_jp: "Oleamon", stage: 5, sprite: "Oleamon", url: "https://digi-api.com/api/v1/digimon/1412" },
  { id: "6-206", name_en: "Cthyllamon", name_jp: "Cthyllamon", stage: 6, sprite: "Cthyllamon", url: "https://digi-api.com/api/v1/digimon/1435" },
  { id: "3-110", name_en: "Maquinamon", name_jp: "Maquinamon", stage: 3, sprite: "Maquinamon", url: "https://digi-api.com/api/v1/digimon/1480" },
  { id: "4-192", name_en: "Lianpumon", name_jp: "Lianpumon", stage: 4, sprite: "Lianpumon", url: "https://digi-api.com/api/v1/digimon/1409" },
  { id: "4-193", name_en: "Bombermon", name_jp: "Bombermon", stage: 4, sprite: "Bombermon", url: "https://digi-api.com/api/v1/digimon/1404" },
  { id: "4-194", name_en: "Publimon", name_jp: "Publimon", stage: 4, sprite: "Publimon", url: "https://digi-api.com/api/v1/digimon/1420" },
  { id: "4-195", name_en: "Xiquemon", name_jp: "Xiquemon", stage: 4, sprite: "Xiquemon", url: "https://digi-api.com/api/v1/digimon/1416" },
  { id: "5-202", name_en: "Xingtianmon", name_jp: "Xingtianmon", stage: 5, sprite: "Xingtianmon", url: "https://digi-api.com/api/v1/digimon/1415" },
  { id: "5-203", name_en: "Fumamon", name_jp: "Fumamon", stage: 5, sprite: "Fumamon", url: "https://digi-api.com/api/v1/digimon/1408" },
  { id: "5-204", name_en: "Oboromon", name_jp: "Oboromon", stage: 5, sprite: "Oboromon", url: "https://digi-api.com/api/v1/digimon/1411" },
  { id: "6-207", name_en: "Dijiangmon", name_jp: "Dijiangmon", stage: 6, sprite: "Dijiangmon", url: "https://digi-api.com/api/v1/digimon/1436" },
  { id: "6-208", name_en: "Jougamon", name_jp: "Jougamon", stage: 6, sprite: "Jougamon", url: "https://digi-api.com/api/v1/digimon/1468" },
  { id: "6-209", name_en: "Takutoumon", name_jp: "Takutoumon", stage: 6, sprite: "Takutoumon", url: "https://digi-api.com/api/v1/digimon/1444" },
  { id: "7-069", name_en: "Takutoumon: Wrath Mode", name_jp: "Takutoumon(Wrath Mode)", stage: 7, sprite: "Takutoumon_ Wrath Mode", url: "https://digi-api.com/api/v1/digimon/1456" },
  { id: "4-196", name_en: "Raptordramon", name_jp: "Raptordramon", stage: 4, sprite: "Raptordramon", url: "https://digi-api.com/api/v1/digimon/712" },
  { id: "4-197", name_en: "Sistermon Noir", name_jp: "Sistermon Noir", stage: 4, sprite: "Sistermon Noir", url: "https://digi-api.com/api/v1/digimon/1155" },
  { id: "5-205", name_en: "Luminamon", name_jp: "Luminamon", stage: 5, sprite: "Luminamon", url: "https://digi-api.com/api/v1/digimon/1136" },
  { id: "7-070", name_en: "TyrantKabuterimon", name_jp: "Tyrant Kabuterimon", stage: 7, sprite: "TyrantKabuterimon", url: "https://digi-api.com/api/v1/digimon/782" },
];

// [fromNodeId, toNodeId]
export const EXTERNAL_EDGES = [
  ["0-001", "1-032"], // Digiegg can also hatch Leafmon
  ["1-032", "2-033"], // Leafmon -> Minomon
  ["2-028", "3-086"], // Yokomon (Pyocomon) -> Pteromon
  ["3-086", "4-153"], // Pteromon -> Galemon
  ["4-153", "5-151"], // Galemon -> GrandGalemon
  ["5-151", "6-151"], // GrandGalemon -> Zephagamon
  ["6-151", "7-046"], // Zephagamon -> Cernumon (TCG green Lv6 -> Lv7 EX9-045)
  ["3-033", "4-154"], // Hagurumon -> Hi-Commandramon
  ["4-154", "5-152"], // Hi-Commandramon -> Tankdramon
  ["5-152", "6-080"], // Tankdramon -> Machinedramon
  ["2-011", "3-087"], // Kapurimon -> Espimon
  ["3-087", "4-155"], // Espimon -> HoverEspimon
  ["4-155", "5-152"], // HoverEspimon -> Tankdramon (TCG black Lv4 -> black Lv5)
  ["2-015", "3-088"], // Motimon -> Solarmon
  ["3-088", "4-057"], // Solarmon -> Guardromon
  ["4-057", "5-153"], // Guardromon -> Gigadramon
  ["5-153", "6-080"], // Gigadramon -> Machinedramon
  ["3-031", "4-156"], // Gotsumon -> Icemon
  ["4-156", "5-154"], // Icemon -> Meteormon
  ["5-154", "6-091"], // Meteormon -> MetalGarurumon
  ["5-105", "6-152"], // Paildramon -> Imperialdramon (Dragon Mode)
  ["6-152", "7-019"], // Dragon Mode -> Fighter Mode
  ["3-085", "4-157"], // Renamon -> Kyubimon
  ["4-157", "5-155"], // Kyubimon -> Taomon
  ["5-155", "6-153"], // Taomon -> Sakuyamon
  ["6-153", "6-127"], // Sakuyamon -> Sakuyamon X (same-stage X antibody)
  ["5-063", "6-154"], // Lillymon -> Hydramon (TCG green Lv5 -> green Lv6)
  ["6-154", "7-046"], // Hydramon -> Cernumon (TCG green Lv6 -> Lv7 EX9-045)
  ["4-043", "5-156"], // Frigimon -> Polarbearmon
  ["5-156", "6-091"], // Polarbearmon -> MetalGarurumon (TCG blue Lv5 -> blue Lv6)
  // Wave 2 edges (+50 -> 80)
  ["0-001", "1-033"], // Digiegg -> Curimon
  ["1-033", "2-038"], // Curimon -> Gurimon
  ["2-038", "3-089"], // Gurimon -> Gammamon
  ["2-013", "3-089"], // Koromon -> Gammamon
  ["3-089", "4-158"], // Gammamon -> BetelGammamon
  ["4-158", "5-157"], // BetelGammamon -> Canoweissmon
  ["5-157", "6-155"], // Canoweissmon -> Siriusmon
  ["6-155", "7-047"], // Siriusmon -> Proximamon
  ["3-089", "4-159"], // Gammamon -> GulusGammamon
  ["4-159", "5-158"], // GulusGammamon -> Regulusmon
  ["5-158", "6-156"], // Regulusmon -> Arcturusmon
  ["6-156", "7-047"], // Arcturusmon -> Proximamon
  ["2-004", "3-090"], // Bukamon -> Jellymon
  ["3-090", "4-160"], // Jellymon -> TeslaJellymon
  ["4-160", "5-159"], // TeslaJellymon -> Thetismon
  ["5-159", "6-157"], // Thetismon -> Amphimon
  ["6-157", "7-032"], // Amphimon -> Omnimon
  ["2-012", "3-091"], // Kokomon -> Angoramon
  ["2-016", "3-091"], // Nyaromon -> Angoramon
  ["3-091", "4-161"], // Angoramon -> SymbareAngoramon
  ["4-161", "5-160"], // SymbareAngoramon -> Lamortmon
  ["5-160", "6-158"], // Lamortmon -> Diarbbitmon
  ["6-158", "7-046"], // Diarbbitmon -> Cernumon
  ["1-026", "2-039"], // Zurumon -> Bowmon
  ["2-039", "3-092"], // Bowmon -> Loogamon
  ["3-092", "4-162"], // Loogamon -> Loogarmon
  ["4-162", "5-161"], // Loogarmon -> Soloogarmon
  ["5-161", "6-159"], // Soloogarmon -> Fenriloogamon
  ["6-159", "7-048"], // Fenriloogamon -> Fenriloogamon: Takemikazuchi
  ["6-148", "7-048"], // Kazuchimon -> Fenriloogamon: Takemikazuchi
  ["2-016", "3-093"], // Nyaromon -> Shoemon
  ["3-093", "4-163"], // Shoemon -> ShoeShoemon
  ["4-163", "5-162"], // ShoeShoemon -> Chaperomon
  ["5-162", "6-160"], // Chaperomon -> Cendrillmon
  ["6-160", "7-049"], // Cendrillmon -> Nyabootmon
  ["6-151", "7-050"], // Zephagamon -> Vortexdramon
  ["5-156", "6-161"], // Polarbearmon -> Skadimon
  ["6-161", "7-032"], // Skadimon -> Omnimon
  ["6-161", "7-046"], // Skadimon -> Cernumon
  ["2-011", "3-094"], // Kapurimon -> Commandramon
  ["3-094", "4-154"], // Commandramon -> Hi-Commandramon
  ["3-094", "4-164"], // Commandramon -> Sealsdramon
  ["4-164", "5-152"], // Sealsdramon -> Tankdramon
  ["5-152", "6-162"], // Tankdramon -> Brigadramon
  ["6-162", "7-045"], // Brigadramon -> Chaosdramon
  ["6-162", "7-008"], // Brigadramon -> Chaosmon
  ["3-068", "4-165"], // Sunarizamon -> Landramon
  ["4-165", "5-163"], // Landramon -> Proganomon
  ["5-163", "6-163"], // Proganomon -> Pyramidimon
  ["6-163", "7-051"], // Pyramidimon -> Magneticdramon
  // Wave 3 edges (+203 -> 283)
  ["0-001", "1-034"], // Digiegg -> Yolkmon
  ["1-034", "2-040"], // Yolkmon -> Fluffymon
  ["2-040", "3-086"], // Fluffymon -> Pteromon
  ["0-001", "1-035"], // Digiegg -> Puyomon
  ["1-035", "2-041"], // Puyomon -> Puyoyomon
  ["2-041", "3-093"], // Puyoyomon -> Shoemon
  ["0-001", "1-036"], // Digiegg -> Pusumon
  ["1-036", "2-042"], // Pusumon -> Pusurimon
  ["2-042", "3-035"], // Pusurimon -> Herissmon
  ["0-001", "1-037"], // Digiegg -> Paomon
  ["1-037", "2-043"], // Paomon -> Xiaomon
  ["2-043", "3-045"], // Xiaomon -> Labramon
  ["3-045", "4-178"], // Labramon -> Seasarmon
  ["4-178", "5-018"], // Seasarmon -> Cerberusmon
  ["5-018", "6-189"], // Cerberusmon -> Plutomon
  ["6-189", "7-057"], // Plutomon -> Plutomon (Fusion)
  ["3-084", "4-166"], // Pulsemon -> Exermon
  ["3-084", "4-167"], // Pulsemon -> Runnermon
  ["3-084", "4-168"], // Pulsemon -> Namakemon
  ["4-166", "5-164"], // Exermon -> Pistmon
  ["4-166", "5-165"], // Exermon -> Climbmon
  ["4-167", "5-165"], // Runnermon -> Climbmon
  ["4-167", "5-166"], // Runnermon -> Shootmon
  ["4-167", "5-167"], // Runnermon -> Tempomon
  ["4-168", "5-167"], // Namakemon -> Tempomon
  ["4-168", "5-168"], // Namakemon -> Divemon
  ["5-164", "6-164"], // Pistmon -> Achillesmon
  ["5-166", "6-164"], // Shootmon -> Achillesmon
  ["5-165", "6-165"], // Climbmon -> Shivamon
  ["5-167", "6-165"], // Tempomon -> Shivamon
  ["5-168", "6-166"], // Divemon -> Shroudmon
  ["5-164", "6-166"], // Pistmon -> Shroudmon
  ["6-165", "7-052"], // Shivamon -> Quantumon
  ["6-166", "7-062"], // Shroudmon -> Abbadomon Core
  ["6-164", "7-059"], // Achillesmon -> Chaosmon: Valdur Arm
  ["2-013", "3-095"], // Koromon -> Elizamon
  ["2-038", "3-095"], // Gurimon -> Elizamon
  ["3-095", "4-169"], // Elizamon -> Dimetromon
  ["4-169", "5-169"], // Dimetromon -> Lamiamon
  ["5-169", "6-167"], // Lamiamon -> Medusamon
  ["6-167", "7-058"], // Medusamon -> Fanglongmon: Ruin Mode
  ["3-037", "4-170"], // Impmon -> Punkmon
  ["4-170", "5-170"], // Punkmon -> Loudmon
  ["5-170", "6-168"], // Loudmon -> HeavyMetaldramon
  ["6-168", "7-005"], // HeavyMetaldramon -> Beelzemon: Blast Mode
  ["4-111", "5-171"], // Shellmon -> MarineBullmon
  ["5-171", "6-169"], // MarineBullmon -> Ryugumon
  ["6-169", "6-001"], // Ryugumon -> Aegisdramon
  ["6-169", "7-024"], // Ryugumon -> Leviamon X
  ["5-107", "6-170"], // Phantomon -> Necromon
  ["6-170", "7-029"], // Necromon -> Mastemon
  ["4-155", "5-172"], // HoverEspimon -> Oblivimon
  ["5-172", "6-171"], // Oblivimon -> Invisimon
  ["6-171", "7-061"], // Invisimon -> Omnimon Alter-B
  ["4-154", "5-173"], // Hi-Commandramon -> Cargodramon
  ["5-173", "6-162"], // Cargodramon -> Brigadramon
  ["4-162", "5-174"], // Loogarmon -> Helloogarmon
  ["5-174", "6-159"], // Helloogarmon -> Fenriloogamon
  ["3-089", "4-171"], // Gammamon -> KausGammamon
  ["3-089", "4-172"], // Gammamon -> WezenGammamon
  ["4-171", "5-157"], // KausGammamon -> Canoweissmon
  ["4-172", "5-157"], // WezenGammamon -> Canoweissmon
  ["6-155", "7-052"], // Siriusmon -> Quantumon
  ["6-157", "7-052"], // Amphimon -> Quantumon
  ["6-158", "7-052"], // Diarbbitmon -> Quantumon
  ["4-095", "5-175"], // Parasaurmon -> Ajatarmon
  ["5-175", "6-172"], // Ajatarmon -> BloomLordmon
  ["5-130", "6-172"], // Toropiamon -> BloomLordmon
  ["6-172", "7-053"], // BloomLordmon -> Tlalocmon
  ["6-172", "7-046"], // BloomLordmon -> Cernumon
  ["6-154", "7-053"], // Hydramon -> Tlalocmon
  ["5-154", "7-053"], // Meteormon -> Tlalocmon
  ["4-135", "6-173"], // Tyrannomon -> Dinomon
  ["4-023", "6-173"], // DarkTyrannomon -> Dinomon
  ["5-093", "6-173"], // MetalTyrannomon -> Dinomon
  ["6-173", "7-014"], // Dinomon -> Examon
  ["4-156", "5-176"], // Icemon -> Frozomon
  ["5-176", "6-174"], // Frozomon -> FrosVelgrmon
  ["6-174", "6-146"], // FrosVelgrmon -> Vikemon
  ["0-001", "1-038"], // Digiegg -> Pupumon
  ["1-038", "2-044"], // Pupumon -> Puroromon
  ["2-044", "3-096"], // Puroromon -> FanBeemon
  ["3-096", "4-173"], // FanBeemon -> Waspmon
  ["3-096", "4-174"], // FanBeemon -> ForgeBeemon
  ["4-173", "5-017"], // Waspmon -> CannonBeemon
  ["4-173", "5-177"], // Waspmon -> Vespamon
  ["4-174", "5-177"], // ForgeBeemon -> Vespamon
  ["5-177", "6-175"], // Vespamon -> QueenBeemon
  ["5-017", "6-175"], // CannonBeemon -> QueenBeemon
  ["5-177", "6-135"], // Vespamon -> TigerVespamon
  ["6-175", "7-053"], // QueenBeemon -> Tlalocmon
  ["0-001", "1-039"], // Digiegg -> Popomon
  ["1-039", "2-045"], // Popomon -> Frimon
  ["2-045", "3-097"], // Frimon -> Liollmon
  ["3-097", "4-175"], // Liollmon -> Liamon
  ["4-175", "5-065"], // Liamon -> LoaderLeomon
  ["5-065", "6-021"], // LoaderLeomon -> BanchoLeomon
  ["6-021", "7-059"], // BanchoLeomon -> Chaosmon: Valdur Arm
  ["6-140", "7-059"], // Varodurumon -> Chaosmon: Valdur Arm
  ["2-026", "3-098"], // Wanyamon -> Bearmon
  ["3-098", "4-176"], // Bearmon -> Gryzmon
  ["4-176", "5-178"], // Gryzmon -> GrapLeomon
  ["5-178", "6-176"], // GrapLeomon -> Marsmon
  ["5-178", "6-177"], // GrapLeomon -> Callismon
  ["2-024", "3-099"], // Tsunomon -> Kotemon
  ["3-099", "4-177"], // Kotemon -> Dinohumon
  ["4-177", "5-179"], // Dinohumon -> Kyukimon
  ["5-179", "6-132"], // Kyukimon -> SlashAngemon
  ["2-026", "3-100"], // Wanyamon -> Koemon
  ["3-100", "4-058"], // Koemon -> Hookmon
  ["4-058", "5-180"], // Hookmon -> Assaultmon
  ["5-180", "6-178"], // Assaultmon -> Cannondramon
  ["2-028", "3-101"], // Yokomon -> Hyokomon
  ["3-101", "4-179"], // Hyokomon -> Buraimon
  ["4-179", "5-181"], // Buraimon -> Butenmon
  ["5-181", "6-179"], // Butenmon -> Chronomon Holy Mode
  ["6-179", "7-054"], // Chronomon Holy Mode -> Chronomon Destroy Mode
  ["3-015", "4-180"], // Dorumon -> DexDorugamon
  ["4-180", "5-182"], // DexDorugamon -> DexDoruGreymon
  ["5-182", "6-180"], // DexDoruGreymon -> DexDorugoramon
  ["6-180", "7-055"], // DexDorugoramon -> Death-X-mon
  ["2-013", "3-102"], // Koromon -> Flamon
  ["3-102", "4-001"], // Flamon -> Agunimon
  ["2-024", "3-103"], // Tsunomon -> Strabimon
  ["3-103", "4-072"], // Strabimon -> Lobomon
  ["3-076", "4-181"], // Tinkermon -> Kazemon
  ["4-181", "5-183"], // Kazemon -> Zephyrmon
  ["4-181", "5-184"], // Kazemon -> JetSilphymon
  ["5-183", "6-006"], // Zephyrmon -> AncientKazemon
  ["5-184", "6-006"], // JetSilphymon -> AncientKazemon
  ["3-073", "4-182"], // Tentomon -> Beetlemon
  ["4-182", "5-185"], // Beetlemon -> MetalKabuterimon
  ["4-182", "5-186"], // Beetlemon -> RhinoKabuterimon
  ["5-185", "6-003"], // MetalKabuterimon -> AncientBeetlemon
  ["5-186", "6-003"], // RhinoKabuterimon -> AncientBeetlemon
  ["3-097", "4-183"], // Liollmon -> Loweemon
  ["4-183", "5-053"], // Loweemon -> JagerLoweemon
  ["2-016", "3-104"], // Nyaromon -> Luxmon
  ["2-021", "3-104"], // Tokomon -> Luxmon
  ["3-104", "4-004"], // Luxmon -> Angemon
  ["4-004", "5-187"], // Angemon -> ArkhaiAngemon
  ["5-004", "6-194"], // Angewomon -> LovelyAngemon
  ["5-187", "6-193"], // ArkhaiAngemon -> Dominimon
  ["5-069", "6-193"], // MagnaAngemon -> Dominimon
  ["5-187", "6-195"], // ArkhaiAngemon -> Mitamamon
  ["5-059", "6-181"], // LadyDevimon -> Minervamon
  ["5-004", "6-182"], // Angewomon -> Mervamon
  ["6-181", "7-030"], // Minervamon -> Minervamon X
  ["4-111", "6-184"], // Shellmon -> Venusmon
  ["5-004", "6-184"], // Angewomon -> Venusmon
  ["5-063", "6-185"], // Lillymon -> Ceresmon
  ["5-004", "6-186"], // Angewomon -> Junomon
  ["6-186", "7-056"], // Junomon -> Junomon: Hysteric Mode
  ["5-141", "6-187"], // Whamon -> Neptunemon
  ["4-017", "6-187"], // Coelamon -> Neptunemon
  ["6-001", "7-065"], // Aegisdramon -> Omnimon Zwart
  ["5-097", "6-188"], // Mummymon -> Bacchusmon
  ["4-049", "6-188"], // Gekomon -> Bacchusmon
  ["4-175", "6-183"], // Liamon -> Merukimon
  ["5-178", "6-183"], // GrapLeomon -> Merukimon
  ["5-059", "6-190"], // LadyDevimon -> BeelStarmon
  ["4-026", "6-191"], // Deputymon -> MagnaKidmon
  ["4-026", "6-192"], // Deputymon -> AvengeKidmon
  ["6-050", "7-058"], // Fanglongmon -> Fanglongmon: Ruin Mode
  ["6-080", "7-065"], // Machinedramon -> Omnimon Zwart
  ["6-135", "7-061"], // TigerVespamon -> Omnimon Alter-B
  ["6-001", "7-060"], // Aegisdramon -> Omnimon Zwart Defeat
  ["6-182", "7-060"], // Mervamon -> Omnimon Zwart Defeat
  ["6-075", "7-061"], // Leviamon -> Omnimon Alter-B
  ["6-190", "7-060"], // BeelStarmon -> Omnimon Zwart Defeat
  ["4-032", "5-188"], // Dolphmon -> Huankunmon
  ["4-107", "5-188"], // Seadramon -> Huankunmon
  ["5-188", "6-196"], // Huankunmon -> Xiangpengmon
  ["5-065", "6-197"], // LoaderLeomon -> Erlangmon
  ["5-181", "6-197"], // Butenmon -> Erlangmon
  ["6-197", "7-063"], // Erlangmon -> Erlangmon: Blast Mode
  ["5-179", "6-198"], // Kyukimon -> Nezhamon
  ["5-187", "6-198"], // ArkhaiAngemon -> Nezhamon
  ["6-198", "7-064"], // Nezhamon -> Nezhamon: Crimson Mode
  ["4-026", "5-170"], // Deputymon -> Loudmon
  ["4-178", "6-195"], // Seasarmon -> Mitamamon
  ["4-175", "5-178"], // Liamon -> GrapLeomon
  ["6-174", "7-050"], // FrosVelgrmon -> Vortexdramon
  ["6-174", "7-046"], // FrosVelgrmon -> Cernumon
  ["6-176", "7-018"], // Marsmon -> GraceNovamon
  ["6-177", "7-031"], // Callismon -> Ogudomon
  ["6-178", "7-045"], // Cannondramon -> Chaosdramon
  ["6-048", "7-043"], // EmperorGreymon -> Jesmon GX
  ["6-083", "7-042"], // MagnaGarurumon -> Gabumon (Bond of Friendship)
  ["6-006", "7-050"], // AncientKazemon -> Vortexdramon
  ["6-003", "7-051"], // AncientBeetlemon -> Magneticdramon
  ["6-183", "7-018"], // Merukimon -> GraceNovamon
  ["6-184", "7-018"], // Venusmon -> GraceNovamon
  ["6-185", "7-046"], // Ceresmon -> Cernumon
  ["6-185", "7-018"], // Ceresmon -> GraceNovamon
  ["6-187", "7-018"], // Neptunemon -> GraceNovamon
  ["6-188", "7-018"], // Bacchusmon -> GraceNovamon
  ["6-191", "7-005"], // MagnaKidmon -> Beelzemon: Blast Mode
  ["6-192", "7-005"], // AvengeKidmon -> Beelzemon: Blast Mode
  ["6-193", "7-020"], // Dominimon -> Imperialdramon: Paladin Mode
  ["6-194", "7-029"], // LovelyAngemon -> Mastemon
  ["6-195", "7-048"], // Mitamamon -> Fenriloogamon: Takemikazuchi
  ["6-196", "7-050"], // Xiangpengmon -> Vortexdramon
  // Wave 4 edges (+96 -> 379)
  ["0-001", "1-040"], // Digiegg -> Pafumon
  ["1-040", "2-046"], // Pafumon -> Kyaromon
  ["2-046", "3-019"], // Kyaromon -> Elecmon
  ["2-046", "3-109"], // Kyaromon -> Ukkomon
  ["3-019", "4-184"], // Elecmon -> Aegiomon
  ["3-109", "4-184"], // Ukkomon -> Aegiomon
  ["3-109", "7-068"], // Ukkomon -> BigUkkomon
  ["4-184", "5-189"], // Aegiomon -> Aegiochusmon
  ["4-184", "5-190"], // Aegiomon -> Aegiochusmon: Dark
  ["4-184", "5-191"], // Aegiomon -> Aegiochusmon: Blue
  ["4-184", "5-192"], // Aegiomon -> Aegiochusmon: Green
  ["4-184", "5-193"], // Aegiomon -> Aegiochusmon: Holy
  ["5-189", "6-199"], // Aegiochusmon -> Jupitermon
  ["5-190", "6-199"], // Aegiochusmon: Dark -> Jupitermon
  ["5-191", "6-199"], // Aegiochusmon: Blue -> Jupitermon
  ["5-192", "6-199"], // Aegiochusmon: Green -> Jupitermon
  ["5-193", "6-199"], // Aegiochusmon: Holy -> Jupitermon
  ["6-199", "7-066"], // Jupitermon -> Jupitermon: Wrath Mode
  ["3-066", "5-194"], // Shoutmon -> OmegaShoutmon
  ["5-194", "6-200"], // OmegaShoutmon -> Shoutmon DX
  ["5-194", "6-201"], // OmegaShoutmon -> Shoutmon X7
  ["6-200", "7-067"], // Shoutmon DX -> Shoutmon X7: Superior Mode
  ["6-201", "7-067"], // Shoutmon X7 -> Shoutmon X7: Superior Mode
  ["2-013", "3-105"], // Koromon -> Gumdramon
  ["2-038", "3-105"], // Gurimon -> Gumdramon
  ["3-105", "4-009"], // Gumdramon -> Arresterdramon
  ["4-009", "6-202"], // Arresterdramon -> Arresterdramon: Superior Mode
  ["6-202", "7-067"], // Arresterdramon: Superior Mode -> Shoutmon X7: Superior Mode
  ["3-106", "4-186"], // Cutemon -> Dorulumon
  ["3-106", "5-205"], // Cutemon -> Luminamon
  ["3-107", "4-185"], // Spadamon -> Ballistamon
  ["3-107", "4-187"], // Spadamon -> Sparrowmon
  ["2-013", "3-106"], // Koromon -> Cutemon
  ["2-021", "3-106"], // Tokomon -> Cutemon
  ["1-034", "2-047"], // Yolkmon -> Pinamon
  ["2-040", "3-107"], // Fluffymon -> Spadamon
  ["2-047", "3-105"], // Pinamon -> Gumdramon
  ["2-047", "3-108"], // Pinamon -> Gaossmon
  ["4-185", "5-122"], // Ballistamon -> Shoutmon X5
  ["4-186", "5-122"], // Dorulumon -> Shoutmon X5
  ["4-187", "5-122"], // Sparrowmon -> Shoutmon X5
  ["3-108", "4-188"], // Gaossmon -> Greymon (2010)
  ["3-108", "4-189"], // Gaossmon -> MailBirdramon
  ["4-188", "5-195"], // Greymon (2010) -> MetalGreymon (2010)
  ["4-189", "5-195"], // MailBirdramon -> MetalGreymon (2010)
  ["4-188", "5-196"], // Greymon (2010) -> Deckerdramon
  ["4-189", "5-197"], // MailBirdramon -> Cyberdramon (2010)
  ["5-195", "6-203"], // MetalGreymon (2010) -> ZekeGreymon
  ["5-196", "6-203"], // Deckerdramon -> ZekeGreymon
  ["5-197", "7-011"], // Cyberdramon (2010) -> DarknessBagramon
  ["6-203", "7-067"], // ZekeGreymon -> Shoutmon X7: Superior Mode
  ["4-190", "5-027"], // SkullKnightmon -> DarkKnightmon
  ["3-037", "4-190"], // Impmon -> SkullKnightmon
  ["3-099", "5-198"], // Kotemon -> Tuwarmon
  ["5-198", "6-204"], // Tuwarmon -> Tactimon
  ["5-198", "6-205"], // Tuwarmon -> Blastmon
  ["6-204", "7-011"], // Tactimon -> DarknessBagramon
  ["6-205", "7-011"], // Blastmon -> DarknessBagramon
  ["4-185", "5-195"], // Ballistamon -> MetalGreymon (2010)
  ["4-186", "5-053"], // Dorulumon -> JagerLoweemon
  ["4-187", "5-184"], // Sparrowmon -> JetSilphymon
  ["3-106", "5-095"], // Cutemon -> Monzaemon
  ["2-047", "3-107"], // Pinamon -> Spadamon
  ["2-047", "3-040"], // Pinamon -> Junkmon
  ["2-045", "3-040"], // Frimon -> Junkmon
  ["2-031", "3-040"], // Tumblemon -> Junkmon
  ["3-040", "4-191"], // Junkmon -> Chamblemon
  ["4-191", "5-201"], // Chamblemon -> Oleamon
  ["4-191", "5-199"], // Chamblemon -> Vulturemon
  ["4-191", "5-200"], // Chamblemon -> Ghilliedhumon
  ["5-201", "6-206"], // Oleamon -> Cthyllamon
  ["6-206", "7-024"], // Cthyllamon -> Leviamon X
  ["5-199", "7-054"], // Vulturemon -> Chronomon Destroy Mode
  ["5-200", "7-046"], // Ghilliedhumon -> Cernumon
  ["2-046", "3-110"], // Kyaromon -> Maquinamon
  ["3-110", "4-192"], // Maquinamon -> Lianpumon
  ["3-110", "4-193"], // Maquinamon -> Bombermon
  ["3-110", "4-194"], // Maquinamon -> Publimon
  ["3-086", "4-195"], // Pteromon -> Xiquemon
  ["4-195", "5-202"], // Xiquemon -> Xingtianmon
  ["4-192", "5-204"], // Lianpumon -> Oboromon
  ["4-193", "5-203"], // Bombermon -> Fumamon
  ["4-194", "5-202"], // Publimon -> Xingtianmon
  ["5-203", "6-209"], // Fumamon -> Takutoumon
  ["5-204", "6-207"], // Oboromon -> Dijiangmon
  ["5-202", "6-208"], // Xingtianmon -> Jougamon
  ["6-209", "7-069"], // Takutoumon -> Takutoumon: Wrath Mode
  ["6-207", "7-060"], // Dijiangmon -> Omnimon Zwart Defeat
  ["6-208", "7-018"], // Jougamon -> GraceNovamon
  ["3-015", "4-196"], // Dorumon -> Raptordramon
  ["4-196", "5-047"], // Raptordramon -> Grademon
  ["3-067", "4-197"], // Sistermon Blanc -> Sistermon Noir
  ["4-197", "5-205"], // Sistermon Noir -> Luminamon
  ["5-205", "7-029"], // Luminamon -> Mastemon
  ["6-066", "7-070"], // HerculesKabuterimon -> TyrantKabuterimon
  ["5-186", "7-070"], // RhinoKabuterimon -> TyrantKabuterimon
];

export const EXTERNAL_ATTRIBUTES = Object.fromEntries(
  EXTERNAL_SPECIES.map(({ id }) => [id, ATTRIBUTES[id]]),
);
// Imperialdramon Dragon Mode is Free, outside the vaccine/data/virus triangle.

export const EXTERNAL_NODE_IDS = new Set(EXTERNAL_SPECIES.map((x) => x.id));

export function externalEvolutionRoutes(fromId) {
  return EXTERNAL_EDGES.filter(([from]) => from === fromId).map(([, targetId]) => ({
    targetId, kind: "normal", careMask: 15, sources: [],
  }));
}

export function applyExternalCatalog(rawNodes) {
  if (!Array.isArray(rawNodes)) throw new Error("upstream DIGIMON_DATA must be an array");
  const byId = new Map();
  for (const node of rawNodes) {
    if (byId.has(node.id)) throw new Error(`Duplicate catalog id: ${node.id}`);
    byId.set(node.id, { ...node, next_evolutions: [...(node.next_evolutions ?? [])] });
  }
  const addedIds = new Set();
  for (const node of EXTERNAL_SPECIES) {
    if (addedIds.has(node.id)) throw new Error(`Duplicate external id: ${node.id}`);
    addedIds.add(node.id);
    if (!Number.isInteger(node.stage) || node.stage < 1 || node.stage > 7) {
      throw new Error(`Invalid external stage: ${node.id}`);
    }
    if (![null, "vaccine", "data", "virus"].includes(EXTERNAL_ATTRIBUTES[node.id])) {
      throw new Error(`Missing or invalid external attribute: ${node.id}`);
    }
    const previous = byId.get(node.id);
    if (previous && (previous.name_en !== node.name_en || previous.stage !== node.stage)) {
      throw new Error(`External id collision: ${node.id} (${previous.name_en} vs ${node.name_en})`);
    }
    if (!previous) byId.set(node.id, { ...node, next_evolutions: [] });
  }
  for (const [from, target] of EXTERNAL_EDGES) {
    const source = byId.get(from);
    if (!source || !byId.has(target)) throw new Error(`Unknown external evolution endpoint: ${from} -> ${target}`);
    if (from === target) throw new Error(`Self evolution edge: ${from}`);
    if (!source.next_evolutions.includes(target)) source.next_evolutions.push(target);
  }
  for (const node of byId.values()) {
    for (const target of node.next_evolutions) {
      if (!byId.has(target)) throw new Error(`Unknown evolution target: ${node.id} -> ${target}`);
    }
  }
  return [...byId.values()];
}
