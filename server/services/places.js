// Named places for the map's detailed weather (temperature, wind and sky at real towns and sites).
// tier 1 is shown on the whole-country view, tier 2 from zoom 7, tier 3 from zoom 9 (capital area, small villages).
// Coordinates are approximate (town centre or the visitor site), good to a few hundred metres.
export const PLACES = [
  // tier 1: main towns and key tour sites
  ['Reykjavík', 64.146, -21.942, 1], ['Keflavík', 64.002, -22.562, 1], ['Selfoss', 63.933, -20.997, 1], ['Vík', 63.419, -19.006, 1],
  ['Höfn', 64.254, -15.212, 1], ['Egilsstaðir', 65.266, -14.395, 1], ['Akureyri', 65.684, -18.090, 1], ['Húsavík', 66.045, -17.338, 1],
  ['Ísafjörður', 66.075, -23.124, 1], ['Stykkishólmur', 65.075, -22.727, 1], ['Borgarnes', 64.539, -21.921, 1], ['Blönduós', 65.660, -20.279, 1],
  ['Kirkjubæjarklaustur', 63.789, -18.054, 1], ['Hveravellir', 64.868, -19.561, 1], ['Mývatn', 65.643, -16.912, 1], ['Jökulsárlón', 64.048, -16.179, 1],
  ['Þingvellir', 64.256, -21.130, 1], ['Landmannalaugar', 63.991, -19.061, 1], ['Patreksfjörður', 65.597, -23.997, 1], ['Þórshöfn', 66.198, -15.333, 1],
  // tier 2: more towns, sites and mountain roads
  ['Hella', 63.835, -20.398, 2], ['Hvolsvöllur', 63.752, -20.225, 2], ['Skógar', 63.528, -19.511, 2], ['Seljalandsfoss', 63.616, -19.989, 2],
  ['Geysir', 64.310, -20.302, 2], ['Gullfoss', 64.326, -20.121, 2], ['Flúðir', 64.135, -20.311, 2], ['Laugarvatn', 64.215, -20.730, 2],
  ['Grindavík', 63.842, -22.433, 2], ['Bláa lónið', 63.880, -22.449, 2], ['Hveragerði', 64.000, -21.187, 2], ['Hellisheiði', 64.020, -21.340, 2],
  ['Þorlákshöfn', 63.857, -21.382, 2], ['Akranes', 64.322, -22.075, 2], ['Grundarfjörður', 64.923, -23.259, 2], ['Ólafsvík', 64.894, -23.709, 2],
  ['Arnarstapi', 64.767, -23.622, 2], ['Búðardalur', 65.109, -21.766, 2], ['Reykholt', 64.665, -21.292, 2], ['Húsafell', 64.700, -20.870, 2],
  ['Hólmavík', 65.705, -21.680, 2], ['Hvammstangi', 65.396, -20.944, 2], ['Sauðárkrókur', 65.746, -19.639, 2], ['Siglufjörður', 66.152, -18.909, 2],
  ['Dalvík', 65.970, -18.529, 2], ['Mývatnsheiði', 65.700, -17.300, 2], ['Dettifoss', 65.814, -16.385, 2], ['Ásbyrgi', 66.020, -16.500, 2],
  ['Raufarhöfn', 66.454, -15.948, 2], ['Vopnafjörður', 65.756, -14.829, 2], ['Seyðisfjörður', 65.260, -14.010, 2], ['Neskaupstaður', 65.148, -13.688, 2],
  ['Reyðarfjörður', 65.032, -14.218, 2], ['Djúpivogur', 64.657, -14.283, 2], ['Skaftafell', 64.016, -16.966, 2], ['Þórsmörk', 63.683, -19.517, 2],
  ['Kerlingarfjöll', 64.640, -19.300, 2], ['Askja', 65.050, -16.750, 2], ['Langjökull', 64.620, -20.300, 2], ['Sólheimajökull', 63.530, -19.370, 2],
  ['Dyrhólaey', 63.403, -19.130, 2], ['Bolungarvík', 66.157, -23.252, 2], ['Þingeyri', 65.874, -23.490, 2], ['Möðrudalur', 65.375, -15.880, 2],
  // tier 3: capital area and small places, shown when zoomed in
  ['Seltjarnarnes', 64.153, -22.000, 3], ['Kópavogur', 64.112, -21.906, 3], ['Hafnarfjörður', 64.067, -21.957, 3], ['Garðabær', 64.089, -21.923, 3],
  ['Mosfellsbær', 64.167, -21.697, 3], ['Álftanes', 64.103, -22.007, 3], ['Heiðmörk', 64.060, -21.800, 3], ['Hólmsheiði', 64.110, -21.690, 3],
  ['Kjalarnes', 64.220, -21.780, 3], ['Esja', 64.245, -21.640, 3], ['Bláfjöll', 63.980, -21.650, 3], ['Geldinganes', 64.160, -21.780, 3],
  ['Sandgerði', 64.040, -22.707, 3], ['Vogar', 63.979, -22.383, 3], ['Krýsuvík', 63.890, -22.060, 3], ['Eyrarbakki', 63.865, -21.150, 3],
  ['Stokkseyri', 63.837, -21.067, 3], ['Hrísey', 65.980, -18.383, 3], ['Grenivík', 65.950, -18.180, 3], ['Ólafsfjörður', 66.073, -18.653, 3],
  ['Goðafoss', 65.683, -17.550, 3], ['Kópasker', 66.300, -16.450, 3], ['Fáskrúðsfjörður', 64.933, -14.017, 3], ['Breiðdalsvík', 64.792, -14.010, 3],
  ['Flateyri', 66.050, -23.510, 3], ['Bíldudalur', 65.686, -23.600, 3], ['Fjallsárlón', 64.016, -16.371, 3], ['Hengill', 64.080, -21.310, 3],
  ['Kjölur', 64.700, -19.700, 3], ['Hvalfjörður', 64.390, -21.460, 3], ['Hellnar', 64.751, -23.648, 3], ['Varmahlíð', 65.553, -19.450, 3],
];
