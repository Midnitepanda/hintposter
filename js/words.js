// Built-in word packs. Each entry is "word|vague hint for the imposter".
// The hint should point in the right direction without giving the word away.
const RAW = {
  "Food": [
    "Pizza|often shared", "Sushi|from the sea", "Pancake|a morning thing", "Taco|you hold it",
    "Popcorn|you hear it get made", "Spaghetti|it can get messy", "Burger|comes in a stack",
    "Ice cream|best when cold", "Donut|has a hole in it somewhere", "Avocado|green inside",
    "Cheese|ages well", "Soup|served in a bowl", "Chocolate|a sweet treat", "Banana|you peel it",
    "Burrito|wrapped up", "French fries|a common side", "Salad|lots of leaves", "Pretzel|twisted",
    "Steak|cooked to order", "Cereal|poured", "Waffle|has a pattern", "Hot dog|ballpark",
    "Watermelon|summer", "Cupcake|birthday", "Ramen|slurp"
  ],
  "Animals": [
    "Giraffe|tall", "Penguin|cold places", "Elephant|never forgets", "Octopus|lives in water",
    "Kangaroo|far away continent", "Owl|awake at night", "Shark|has fins", "Snake|no legs",
    "Monkey|climbs", "Dolphin|smart swimmer", "Lion|has a pride", "Frog|jumps",
    "Bee|busy", "Horse|you can ride it", "Turtle|slow", "Panda|black and white",
    "Spider|many legs", "Bat|upside down", "Camel|desert", "Flamingo|pink",
    "Sloth|takes it easy", "Parrot|talks back", "Crab|walks funny", "Wolf|howls", "Squirrel|stashes things"
  ],
  "Places": [
    "Beach|sandy", "Library|quiet", "Airport|travel", "Hospital|you hope to leave soon",
    "Zoo|you visit animals", "Gym|you sweat", "Movie theater|dark room", "Museum|old things",
    "Casino|risky", "Prison|locked", "Volcano|hot", "Space station|very far up",
    "Waterpark|you get wet", "Bakery|smells good", "Farm|early mornings", "Castle|royal",
    "Subway|underground", "Desert|dry", "Camping site|outdoors overnight", "Mall|lots of stores",
    "Bowling alley|rolling", "Haunted house|spooky", "Laundromat|spinning", "Dentist office|open wide", "Igloo|built from cold"
  ],
  "Jobs": [
    "Firefighter|brave", "Chef|works with heat", "Teacher|has a classroom", "Pilot|high up",
    "Doctor|helps people", "Astronaut|very rare job", "Plumber|fixes things", "Lifeguard|watches closely",
    "Magician|tricks", "Detective|solves things", "Farmer|grows things", "Dentist|close up",
    "Mail carrier|walks a route", "Barber|uses scissors", "Judge|decides", "Clown|makes faces",
    "Photographer|captures moments", "DJ|loud", "Mechanic|gets dirty", "Librarian|organized",
    "Zookeeper|feeds", "Taxi driver|knows the streets", "Spy|secretive", "Baker|early riser", "Referee|whistle"
  ],
  "Sports & Games": [
    "Soccer|played on grass", "Basketball|bouncing", "Chess|thinking", "Bowling|knock things down",
    "Tennis|back and forth", "Golf|quiet please", "Surfing|waves", "Skateboarding|tricks",
    "Boxing|gloves", "Baseball|innings", "Swimming|wet", "Hide and seek|counting",
    "Poker|keep a straight face", "Ping pong|small and fast", "Hockey|cold surface", "Darts|aim",
    "Skiing|snow", "Karate|belts", "Volleyball|net", "Monopoly|takes forever",
    "Tag|running", "Archery|aim", "Wrestling|grabbing", "Jenga|careful", "Mini golf|silly obstacles"
  ],
  "Around the House": [
    "Toaster|kitchen", "Couch|comfy", "Toothbrush|twice a day", "Microwave|beeps",
    "Mirror|reflection", "Pillow|soft", "Fridge|cold inside", "Vacuum|loud",
    "Lamp|light", "Shower|wet", "Remote|you lose it", "Doorbell|someone is here",
    "Blender|loud in the kitchen", "Washing machine|spins", "Candle|smells nice", "Alarm clock|annoying",
    "Ceiling fan|goes round", "Trash can|smelly", "Bathtub|relaxing", "Oven|hot",
    "Umbrella|by the door", "Bookshelf|holds stuff", "Key|small but important", "Stairs|up and down", "Curtains|by the window"
  ],
  "Vehicles": [
    "Bicycle|pedal", "Helicopter|spins", "Submarine|underwater", "Skateboard|wheels",
    "Train|tracks", "Ambulance|siren", "Hot air balloon|floats", "Motorcycle|loud",
    "Rocket|very fast", "Sailboat|wind", "School bus|yellow", "Tractor|farm",
    "Scooter|small", "Limousine|fancy", "Canoe|paddle", "Ice cream truck|music",
    "Fire truck|red", "Cruise ship|vacation", "Taxi|you hail it", "Golf cart|slow",
    "Tank|heavy", "Jet ski|splash", "Garbage truck|early morning", "Roller skates|wheels", "Cable car|hanging"
  ],
  "Holidays & Events": [
    "Birthday|once a year", "Halloween|costumes", "Wedding|a big day", "Christmas|winter",
    "New Year|counting down", "Graduation|caps", "Thanksgiving|big meal", "Valentine's Day|red",
    "Fourth of July|loud sky", "Baby shower|gifts", "Funeral|serious", "Prom|dressing up",
    "Easter|hunting", "Sleepover|staying up late", "Concert|crowd", "Road trip|long drive",
    "Family reunion|relatives", "Field trip|bus ride", "First day of school|nervous", "Camping trip|tents",
    "Job interview|nervous", "Surprise party|shh", "Picnic|outside eating", "Snow day|no school", "Super Bowl|commercials"
  ],
  "Nature & Weather": [
    "Rainbow|colorful", "Tornado|spinning", "Volcano|eruption", "Waterfall|falling",
    "Snowflake|unique", "Lightning|flash", "Cactus|prickly", "Moon|night",
    "Earthquake|shaking", "Ocean|huge", "Mountain|climb", "Sunflower|tall and bright",
    "Fog|hard to see", "Cave|dark", "Glacier|slow", "Mushroom|grows on the ground",
    "Thunder|loud", "Island|surrounded", "Sunset|evening", "Coral reef|colorful",
    "Hurricane|named", "Tree|tall", "Puddle|splash", "Comet|tail", "Quicksand|you sink"
  ],
  "Music & Entertainment": [
    "Guitar|strings", "Drums|loud", "Piano|keys", "Karaoke|singing",
    "Violin|elegant", "Trumpet|blow", "Microphone|speak into it", "Headphones|private listening",
    "Video game|controller", "Cartoon|animated", "Podcast|talking", "Magic trick|surprise",
    "Circus|tents", "Roller coaster|screaming", "Selfie|camera", "Movie trailer|preview",
    "Talent show|stage", "Dance party|moves", "Comic book|panels", "Puppet show|strings",
    "Fireworks|sky", "Escape room|locked in", "Board game|turns", "Theme park|rides", "Jukebox|old school"
  ],
  "Clothing": [
    "Sunglasses|bright days", "Pajamas|bedtime", "Sneakers|feet", "Tuxedo|fancy",
    "Hoodie|cozy", "Scarf|neck", "Raincoat|wet weather", "Swimsuit|summer",
    "Crown|royalty", "Cowboy hat|wild west", "Socks|come in pairs", "Mittens|cold hands",
    "Backpack|carry", "Tie|formal", "Flip flops|beach", "Wedding dress|big day",
    "Belt|holds things up", "Helmet|protection", "Apron|kitchen", "Watch|time",
    "Costume|pretend", "Jeans|blue", "Boots|tough", "Bow tie|fancy", "Beanie|warm head"
  ],
  "Tech & Internet": [
    "Smartphone|pocket", "Wi-Fi|invisible", "Password|secret", "Emoji|little faces",
    "Robot|beep boop", "Laptop|folds", "Charger|plug in", "Virus|bad news",
    "Meme|funny", "Selfie stick|reach", "Drone|flies", "Text message|quick",
    "Printer|paper jam", "Keyboard|typing", "Livestream|watch now", "Hashtag|symbol",
    "Smartwatch|wrist", "Video call|faces on screen", "Spam|unwanted", "Search engine|ask anything",
    "Battery|runs out", "Bluetooth|wireless", "Game console|play", "Webcam|watching", "Online shopping|delivery"
  ],
};

export const BUILTIN_PACKS = Object.fromEntries(
  Object.entries(RAW).map(([cat, items]) => [
    cat,
    items.map((s) => {
      const [w, h] = s.split("|");
      return { w, h };
    }),
  ])
);
