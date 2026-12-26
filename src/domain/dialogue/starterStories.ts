import type { Story } from './story.js'

export const starterStories: Readonly<Record<string, Story>> = {
  'starter:street-racer': {
    id: 'street-racer', subject: 'the city circuit',
    open: [
      'I like the city circuit after dark. What would you look for in the first bend?',
      'First bend on my city circuit. What are you watching under the lights?',
      'The lights make that city bend look like a movie. What do you focus on?',
      'I love when the city circuit lights come on. What would guide you into turn one?',
    ],
    replies: [
      'The white line. I can follow that.',
      'The exit! I’m sick of staring at walls.',
      'The curb. I’ll hit it anyway.',
      'The neon sign. Very precise geometry.',
    ],
    reactions: [
      'The white line stays visible when the signs get bright.',
      'Find the exit before the wall gets your attention back.',
      'Leave a tire’s width to the curb. A little room’s worth it.',
      'That sign’s good for noodles. I’d pick a reference on the track.',
    ],
  },
  'starter:precision-driver': {
    id: 'precision-driver', subject: 'a brake marker',
    open: [
      'I like a brake marker I can see every lap. What would you use here?',
      'Pick a brake marker you’d back every lap. What’s it going to be?',
      'What gets to be our brake marker if the scenery can’t be trusted?',
      'Let’s make braking feel familiar. What trackside marker would you choose?',
    ],
    replies: [
      'The distance board. Easy to repeat.',
      'A cone! I’m done with tiny numbers.',
      'The fence post. They all look alike.',
      'That shadow. It moved, but I trust it.',
    ],
    reactions: [
      'Use the same board each lap and adjust from there.',
      'Use a cone off the track. It’ll be easier to spot and harder to move.',
      'Pick the post where the fence changes color. Fewer lookalikes.',
      'A shadow can work until it wanders off for lunch.',
    ],
  },
  'starter:rally-mechanic': {
    id: 'rally-mechanic', subject: 'my service kit',
    open: [
      'There’s a gap in my rally service bag. What would you pack beside the tools?',
      'The tools are packed. What earns the last slot in my rally service bag?',
      'My service bag has room for one more thing. What’ll annoy the tools least?',
      'I’ve packed the tools. What else would make a long rally day easier?',
    ],
    replies: [
      'Clean rags. Plenty for both of us.',
      'A lamp! I’m sick of working blind.',
      'Spare socks. Everything’ll get wet.',
      'A crystal ball. Saves on diagnostics.',
    ],
    reactions: [
      'I’ll seal the rags in a bag so the clean ones stay clean.',
      'I’ll pack the magnetic lamp. It leaves both hands free.',
      'Pack the socks above the tools and seal them in something dry.',
      'The crystal ball can wait until it learns to read a pressure gauge.',
    ],
  },
  'starter:drift-queen': {
    id: 'drift-queen', subject: 'linking two drifts',
    open: [
      'I want a clean link between those drifts. What should it feel like?',
      'Linking those two drifts is the whole show. How should it feel?',
      'What should the middle of two linked drifts feel like, besides sideways?',
      'The link is my favorite part of two drifts. What should it feel like to you?',
    ],
    replies: [
      'One smooth swing. I can find that.',
      'Less snap! I hate fighting the wheel.',
      'I’ll probably straighten too soon.',
      'A shopping cart with ambition.',
    ],
    reactions: [
      'Look through to the next bend. It helps the swing feel like one move.',
      'Leave time between steering inputs. Let the car catch up.',
      'Let it straighten while you practice. The link can wait.',
      'The cart can sit this one out. Its wheels have separate agendas.',
    ],
  },
  'starter:ice-cold-pro': {
    id: 'ice-cold-pro', subject: 'the ice line',
    open: [
      'I leave room wherever the ice shines. Which line looks best to you?',
      'You get one line across that icy bend. Where are you putting the car?',
      'That bend’s got a big shiny patch. Which line keeps us off the glass?',
      'We can take our time on this ice. Which part of the bend looks grippiest?',
    ],
    replies: [
      'The dull strip. It looks like snow.',
      'The outside! I want room to slide.',
      'Nowhere. All of it looks slick.',
      'Straight through. Ice loves confidence.',
    ],
    reactions: [
      'That dull strip does look less polished. Try it at practice pace.',
      'Give yourself room on the way in, so you have some left on exit.',
      'If it all looks slick, slow down before the bend and feel it out.',
      'Ice appreciates confidence about as much as it appreciates applause.',
    ],
  },
  'starter:rebel': {
    id: 'rebel', subject: 'my jacket patch',
    open: [
      'I’ve got one bare spot on my jacket. What would you stitch there?',
      'One spot left on my jacket. What patch would you put on it?',
      'My jacket’s got room for one more bad decision. What patch goes there?',
      'I’m making a patch for this bare spot on my jacket. What should I put on it?',
    ],
    replies: [
      'A little crow. It’d suit you.',
      'A warning stripe! Make it loud.',
      'Leave it bare. The thread won’t last.',
      'A permission slip. Very on-brand.',
    ],
    reactions: [
      'A crow works. I’ll give it a little silver key in its beak.',
      'Green tape first. I want to see that stripe from the other end.',
      'I’ve got heavy thread. This spot can wait for the right patch.',
      'I’ll sew the permission slip on upside down, pending approval.',
    ],
  },
  'starter:veteran': {
    id: 'veteran', subject: 'the old circuit',
    open: [
      'I know the old circuit by heart. What should we keep when they redraw it?',
      'They can redraw my old circuit, but we keep one thing. What gets your vote?',
      'They’re redrawing the old circuit. Which bit do we save from the eraser?',
      'I’ve got a soft spot for the old circuit. What should carry over to the new one?',
    ],
    replies: [
      'The corner names. Tell us the stories.',
      'The pit clock! It still works fine.',
      'An old map. The rest’ll disappear.',
      'A cone in a glass case. With a plaque.',
    ],
    reactions: [
      'Keep the names on the map. I can explain which ones made us laugh.',
      'I’ll put the clock by the new pit door, where people still need it.',
      'We can hang the map beside the new one, so folks can trace both.',
      'That cone can go in the lobby, still bent on one side.',
    ],
  },
  'starter:rally-specialist': {
    id: 'rally-specialist', subject: 'the blind crest',
    open: [
      'I want one clear pace note at this blind crest. What would you call out?',
      'Blind crest ahead. What pace note’s worth shouting to me?',
      'The road’s hiding over this crest. What should my co-driver tell me?',
      'A good call keeps me calm over a blind crest. What would you say?',
    ],
    replies: [
      '“Keep center.” Clear and easy.',
      '“Slow now!” No more late warnings.',
      '“Bend after.” I’ll forget which way.',
      '“Surprise!” Technically accurate.',
    ],
    reactions: [
      '“Keep center” does a lot with two words. I’d leave it that short.',
      'Call “slow” before the climb, while I’ve got time to react.',
      'Add left or right to “bend after.” Say it in the same breath.',
      'Save “surprise” for the spare snack in the glove box.',
    ],
  },
  'starter:daredevil': {
    id: 'daredevil', subject: 'my practice jump',
    open: [
      'I’m trying the short ramp first. What makes that practice jump a good one?',
      'My first jump is off the short ramp. What counts as sticking it?',
      'I’ll try the small ramp before the moon. What would a good landing look like?',
      'I want to start on the little ramp. What would make the landing feel right?',
    ],
    replies: [
      'Four wheels down. We can build on it.',
      'Keep it straight! No more crooked ramps.',
      'Just get down. It’ll probably bounce.',
      'A soft landing and a ten from the cones.',
    ],
    reactions: [
      'Four wheels down is enough. I can try more distance another run.',
      'I’ll check the ramp’s lined up before I ask the car to stay straight.',
      'I’ll keep it slow and see how the car settles after the bounce.',
      'The cones can score it when they agree to stop moving the goalposts.',
    ],
  },
  'starter:speed-demon': {
    id: 'speed-demon', subject: 'the last upshift',
    open: [
      'I drive the long straight by ear. What would tell you it’s time to shift?',
      'You’re flat out on the straight. What sound tells you to take the next gear?',
      'My engine has opinions down the straight. Which sound says it wants a shift?',
      'Listen with me on the straight. What sound tells you the next gear is ready?',
    ],
    replies: [
      'When the note climbs and holds.',
      'The limiter! I hate that stutter.',
      'I can’t hear it over everything else.',
      'A dinner bell. I’m very well trained.',
    ],
    reactions: [
      'Good ear. I use the note just before it starts to break up.',
      'On the next pass, try to shift just before the stutter starts.',
      'Use the dash for now. One clear cue is plenty.',
      'If the dinner bell rings, the engine can wait till we’ve eaten.',
    ],
  },
  'starter:rookie': {
    id: 'rookie', subject: 'my practice notes',
    open: [
      'I brought a notebook to practice. What should I write down after a lap?',
      'One slot on my practice sheet. What’s worth writing down after a lap?',
      'My practice notebook looks alarmingly blank. What should go on page one?',
      'I’m starting a practice notebook. What would you write down first?',
    ],
    replies: [
      'One thing that felt good. Keep it.',
      'The cone count! I’m sick of clipping them.',
      'The bad turns. I’ll run out of space.',
      '“Dear diary, the cones started it.”',
    ],
    reactions: [
      'I’ll write down what worked so I know what to try again.',
      'I’ll note which cone I clipped. That gives me a corner to work on.',
      'I’ll give the worst turn one line. The rest can wait till next time.',
      'The cones can have their side of the story on page two.',
    ],
  },
  'starter:underground-racer': {
    id: 'underground-racer', subject: 'the basement league',
    open: [
      'I run a sim league in a basement. What should the invite say?',
      'I’m opening the basement sim league to new drivers. What goes on the invite?',
      'What would you put on an invite to my definitely mysterious basement sim league?',
      'I want people to feel welcome at my basement sim league. What should I write?',
    ],
    replies: [
      '“First-timers welcome. We’ll help.”',
      '“Bring a chair!” We’re short on seats.',
      '“Come if you want. It’ll be empty.”',
      '“Black tie. Folding chairs provided.”',
    ],
    reactions: [
      'I’ll add that we keep one open seat for people to try it.',
      'I’ll put “bring a chair” on the invite and leave two by the door.',
      'I’ll send the invite anyway. A league can start with two people.',
      'Black tie it is. I’ll polish the tin that holds the entry slips.',
    ],
  },
  'starter:strategist': {
    id: 'strategist', subject: 'one practice lap',
    open: [
      'One practice lap left. What would you spend it on?',
      'We’ve got one practice lap left. Where do you make it count?',
      'One lap left in the practice budget. What are you buying with it?',
      'There’s time for one more practice lap. What would help you most?',
    ],
    replies: [
      'One clean hairpin. Bring that back.',
      'A full run! Stop stopping for notes.',
      'The first bend. I’ll spoil it anyway.',
      'Color-code my excuses. Gold for wind.',
    ],
    reactions: [
      'One clean hairpin gives you a clear thing to repeat in the race.',
      'Go straight through, then take your notes with the engine off.',
      'Use a slower entry on that first bend and see what changes.',
      'Put the gold pen away until we’ve checked the actual wind.',
    ],
  },
  'starter:champion': {
    id: 'champion', subject: 'the trophy shelf',
    open: [
      'My trophy has the shelf to itself. What else belongs beside it?',
      'There’s one free spot on my trophy shelf. What’s earned it?',
      'My trophy looks lonely up there. What do we give it for company?',
      'I want to put something beside the trophy. What would you choose?',
    ],
    replies: [
      'Your gloves. Show the work, too.',
      'The crew’s names! Put them up there.',
      'Leave a gap. There might not be a next.',
      'A mirror. In case it needs company.',
    ],
    reactions: [
      'The gloves have a good worn spot at the thumb. I’ll put that side out.',
      'I’ll put the crew’s names next to it, big enough to read.',
      'I’ll leave room for whatever I’m proud of next, trophy or otherwise.',
      'I’m not sure the shelf is ready for two identical egos.',
    ],
  },
  'starter:wildcard': {
    id: 'wildcard', subject: 'my challenge jar',
    open: [
      'I draw a challenge from a jar before friendly races. What goes in it?',
      'My next friendly gets a challenge from the jar. What are you adding?',
      'I’m feeding my challenge jar. What racing dare are you writing on the slip?',
      'Pick a fun challenge for my jar. What should we try in a friendly race?',
    ],
    replies: [
      'Same stock car. Give everyone a shot.',
      'Ban my usual car! I need a change.',
      'Short course. I’ll fade by lap two.',
      'Mandatory bow ties. Huge aero gains.',
    ],
    reactions: [
      'Same stock car is in. We’ll let the corner lines do the talking.',
      'I’ll write “switch cars” and let you pick from everything else.',
      'One short lap goes in the jar. You can spend all of it wide awake.',
      'Only clip-on bow ties. I don’t need anyone perfecting a pit-stop knot.',
    ],
  },
  'starter:fearless-rookie': {
    id: 'fearless-rookie', subject: 'my first head-to-head',
    open: [
      'My first head-to-head is soon. What should I do before I line up?',
      'First two-car heat coming up. What’s my move before the start?',
      'I’m about to race somebody for real. What’s my pre-race ritual?',
      'I’m excited for my first head-to-head. What would you do before the start?',
    ],
    replies: [
      'Wave to the other driver. Say hi.',
      'Shake it off! I hate tense shoulders.',
      'Take a breath. It won’t fix the nerves.',
      'Write a speech. Keep it to three acts.',
    ],
    reactions: [
      'I’ll wave before we line up. It’ll feel more like racing with someone.',
      'I’ll roll my shoulders once and give my hands a moment to loosen up.',
      'I can be nervous and still take one breath before the lights.',
      'I’ll save act two for after the finish. Act one can just be a wave.',
    ],
  },
}
