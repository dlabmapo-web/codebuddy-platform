# Arduino Basics item checklist

Baseline on 16 December 2026. Each link opens the original signed-in Elice page. Tick only after a student walkthrough on the corresponding Cove material. The final section is outside the current 133 items.

## Week 1 · Class · Getting started

- [ ] [Introduction to Arduino](https://dlab.elice.io/lxp/courses/768720/lectures/6658916/lecturepages/54715952) — Use a reading or illustrated lesson.
- [ ] [Set up the CH340 USB driver](https://dlab.elice.io/lxp/courses/768720/lectures/6658916/lecturepages/54715953) — Cove can show instructions. Any required driver is installed on the student’s computer.
- [ ] [Install and explore Arduino IDE](https://dlab.elice.io/lxp/courses/768720/lectures/6658916/lecturepages/54715954) — The desktop IDE is a separate app. Cove can teach this step and run later practice in Chrome.
- [ ] [Digital inputs and outputs](https://dlab.elice.io/lxp/courses/768720/lectures/6658916/lecturepages/54715955) — Explain pins and HIGH / LOW with diagrams.
- [ ] [Explore the Coding Array kit](https://dlab.elice.io/lxp/courses/768720/lectures/6658916/lecturepages/54715956) — Show a labeled board. Students need the physical kit for hands-on work.
- [ ] [Operate an LED with a pushbutton](https://dlab.elice.io/lxp/courses/768720/lectures/6658916/lecturepages/54715957) — On the kit, the D3 button switched the D13 light on and off twice.
- [ ] [Board handling precautions](https://dlab.elice.io/lxp/courses/768720/lectures/6658916/lecturepages/54715959) — Use an illustrated reading.

## Week 1 · Homework · Eight single-choice questions

- [ ] [How fast does electricity travel?](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715961) — Single choice with a correct option and feedback.
- [ ] [Choose a response to an electric shock](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715962) — Single choice. Have the academy review the safety content.
- [ ] [Identify a conductor](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715963) — Single choice.
- [ ] [Explain the bird on a wire](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715964) — Single choice.
- [ ] [Explain the balloon and static electricity](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715965) — Single choice.
- [ ] [Find the inaccurate Arduino code description](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715966) — Single choice with a code example.
- [ ] [Select the correct command description](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715967) — Single choice with the command in the prompt.
- [ ] [Identify the incorrect statement about pin input and output](https://dlab.elice.io/lxp/courses/768720/lectures/6658917/lecturepages/54715968) — Single choice.

## Week 2 · Class · Serial communication and LCD

- [ ] [Opening idea](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715969) — Reading or slides.
- [ ] [Debug Arduino code](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715970) — Teach debugging with Cove’s build messages and run history. No step debugger was verified.
- [ ] [Read the Serial Monitor](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715971) — The Uno sent live sensor readings to Chrome.
- [ ] [Use a two-line LCD](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715973) — Both rows were readable on the kit at address 0x27 after adjusting contrast.
- [ ] [Send text from the computer to the board](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715974) — The MakeWare board echoed messages over USB. Repeat on the class Uno if needed.
- [ ] [Mission 1 · Match the sample LCD layout](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715976) — Two-row text worked on the real screen. Compare the exact spacing with the reference image.
- [ ] [Mission 2 · Use at least three LCD commands](https://dlab.elice.io/lxp/courses/768720/lectures/6658918/lecturepages/54715977) — Initialization, backlight, cursor and printing worked. Have the teacher check the required methods.

## Week 2 · Homework · Counting inputs and controlling the display

- [ ] [Five consecutive D3 presses turn the LED on. Five D5 touches turn it off.](https://dlab.elice.io/lxp/courses/768720/lectures/6658919/lecturepages/54715979) — Both controls worked separately. Test consecutive counts and how a different input resets the sequence.
- [ ] [Turn on the LED after four button presses and three touches](https://dlab.elice.io/lxp/courses/768720/lectures/6658919/lecturepages/54715980) — Check both counters together and handle held buttons.
- [ ] [Start dark. Show “System Ready” and light the LED on a press. Clear both on touch.](https://dlab.elice.io/lxp/courses/768720/lectures/6658919/lecturepages/54715981) — The display and input calls compiled together. Check the startup state and both transitions on the board.
- [ ] [Reproduce the demonstration video](https://dlab.elice.io/lxp/courses/768720/lectures/6658919/lecturepages/54715982) — The written prompt leaves the behavior to the video. Verify timing and outputs against the demonstration.

## Week 3 · Class · Sound and analog signals

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715984) — Reading or slides.
- [ ] [Compare human senses and electronic sensors](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715985) — Illustrated explanation.
- [ ] [Meet the passive buzzer](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715986) — D6 beeped once per button press on the kit.
- [ ] [Exercise 1 · Play a melody](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715987) — Tone generation works. Check the pitch and duration of each note by ear.
- [ ] [Use loops and arrays](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715988) — Explain the programming patterns and provide an optional sketch.
- [ ] [Exercise 2 · Play a second melody](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715989) — Use note and duration arrays. Exact melody and pauses need a listening test.
- [ ] [Move notes into pitches.h](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715990) — A sample with this header compiled. Keep it beside sketch.ino.
- [ ] [Explore the microphone](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715991) — The A0 microphone produced a visible response to separate claps.
- [ ] [Exercise 3 · Two claps switch an LED, then another pair switches it back](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715992) — The physical check detected individual claps. Test the time window and reject a single clap.
- [ ] [Explore the potentiometer](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715993) — The A3 knob changed the Serial Monitor readings on the kit.
- [ ] [Exercise 4 · Convert 0–1023 to 0–5, print both values and graph them](https://dlab.elice.io/lxp/courses/768720/lectures/6658920/lecturepages/54715994) — Plot now shows numeric series in the serial panel. Rehearse an A3 sweep with the teacher’s sketch and compare both traces with the text output.

## Week 3 · Homework · Combine the microphone and knob

- [ ] [Show “Sound” for a detected sound and “Potentiometer” for a knob value of at least 500](https://dlab.elice.io/lxp/courses/768720/lectures/6658921/lecturepages/54715996) — LCD and sensors worked individually. Check the threshold and what takes priority when both conditions apply.
- [ ] [Use sound and knob conditions to control the buzzer](https://dlab.elice.io/lxp/courses/768720/lectures/6658921/lecturepages/54715997) — Check quiet with a high knob setting, then loud with the knob at zero. Confirm sound and silence on the kit.

## Week 4 · Class · Light and the first project

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54715998) — Reading or slides.
- [ ] [Explore the light sensor](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54715999) — The photo cell on A1 responded to shade.
- [ ] [Exercise 1 · Measure brightness](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716000) — Cove recorded a fall from 603 to 238 and recovery to 594 when the sensor was uncovered.
- [ ] [Plan a project](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716001) — Use an explanation and a planning prompt.
- [ ] [Choose a project with sensors](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716002) — Give students a project brief and discussion prompt.
- [ ] [Enter the project name](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716003) — Written response.
- [ ] [Summarize the project](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716004) — Written response with teacher review.
- [ ] [Explain the problem and proposed solution](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716005) — Written response with teacher review.
- [ ] [Continue the sensor project](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716006) — Provide a second work session. Individual project hardware depends on the design.
- [ ] [Mission 1 · Choose melodies from sound, knob and light readings](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716007) — Analog input, serial output and sound compiled together. Verify the selection rules and melodies on hardware.
- [ ] [Review the sensors learned so far](https://dlab.elice.io/lxp/courses/768720/lectures/6658922/lecturepages/54716008) — The topic is clear. Check whether the activity needs a specific interactive response format.

## Week 4 · Homework · Complete the project

- [ ] [Finish the remaining class code, check it on the kit and review it](https://dlab.elice.io/lxp/courses/768720/lectures/6658923/lecturepages/54716010) — Provide a regular sketch and teacher review. Final checks depend on each unfinished project.

## Week 5 · Class · Magnet, temperature and tilt

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716011) — Reading or slides.
- [ ] [Review previous work](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716012) — Reading or discussion.
- [ ] [Introduce the Hall effect sensor](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716013) — Explain how to observe a magnet with the kit.
- [ ] [Exercise 1 · Report magnetic sensor readings on A2](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716014) — Analog input is available. Verify the Hall sensor with a magnet.
- [ ] [Explore temperature and humidity](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716015) — The D12 sensor returned 45 valid readings. Humidity changed when a hand was held nearby.
- [ ] [Exercise 2 · Show temperature and humidity on the LCD and Serial Monitor](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716016) — DHT and LCD compiled together and worked separately. Confirm both outputs update together.
- [ ] [Introduce the tilt switch](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716017) — The concept can be taught. See the hardware issue in the next exercise.
- [ ] [Exercise 3 · Turn the LED and buzzer on when tilted and off otherwise](https://dlab.elice.io/lxp/courses/768720/lectures/6658924/lecturepages/54716018) — The D8 tilt test missed repeated movements. Check the academy example, pin selection and another kit before class.

## Week 5 · Homework · Combine three sensors

- [ ] [Show magnet, temperature, humidity and tilt readings on the LCD](https://dlab.elice.io/lxp/courses/768720/lectures/6658925/lecturepages/54716020) — The code features compile. Tilt remains unreliable and the Hall sensor still needs a magnet test.

## Week 6 · Class · Infrared and the chick game

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658926/lecturepages/54716021) — Reading or slides.
- [ ] [Explore infrared reflection](https://dlab.elice.io/lxp/courses/768720/lectures/6658926/lecturepages/54716022) — D7 changed state when a hand approached the sensor.
- [ ] [Exercise 1 · Report infrared state and control the LED](https://dlab.elice.io/lxp/courses/768720/lectures/6658926/lecturepages/54716023) — Seven cycles were recorded. The kit read HIGH when clear. Check the requested LED polarity because the earlier demo lit on detection.
- [ ] [Plan the second project](https://dlab.elice.io/lxp/courses/768720/lectures/6658926/lecturepages/54716024) — Project brief or written planning exercise.
- [ ] [Work on the sensor project](https://dlab.elice.io/lxp/courses/768720/lectures/6658926/lecturepages/54716025) — Use a project brief and a separate practice sketch if needed.
- [ ] [Make a chick game with temperature, tilt, infrared and custom LCD characters](https://dlab.elice.io/lxp/courses/768720/lectures/6658926/lecturepages/54716026) — The component calls compiled together. Retest tilt and play through all game states.

## Week 6 · Homework · Finish and extend the game

- [ ] [Complete and review the class program on hardware](https://dlab.elice.io/lxp/courses/768720/lectures/6658927/lecturepages/54716028) — Regular submissions work. The game still depends on the tilt check.
- [ ] [Add sounds or new rules to the chick game](https://dlab.elice.io/lxp/courses/768720/lectures/6658927/lecturepages/54716029) — Test the base game and tilt first, then check the new behavior.

## Week 7 · Class · Distance, servos and joystick

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716030) — Reading or slides.
- [ ] [Find real-world sensor applications](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716031) — Use examples or discussion.
- [ ] [Explore ultrasonic distance sensing](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716032) — Explain the trigger and returning pulse.
- [ ] [Exercise 1 · Measure distance and show it on the LCD](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716033) — Pulse timing and LCD code compiled. Test a connected sensor at known distances and with no echo.
- [ ] [Introduce the servo](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716034) — The lesson can be presented. Cove includes the Servo library.
- [ ] [Exercise 2 · Move the servo at startup, then follow the knob](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716035) — Servo and analog inputs compiled. Physical movement with an appropriate power supply remains untested.
- [ ] [Explore the joystick](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716036) — The kit responded on D6, D3 and D11. The class exercise uses different pins.
- [ ] [Exercise 3 · Show joystick direction and click on LCD and serial](https://dlab.elice.io/lxp/courses/768720/lectures/6658928/lecturepages/54716037) — The prompt uses A1, A2 and A3. Confirm the wiring and all four directions. The prior digital test only distinguished axis activity and click.

## Week 7 · Homework · Steering

- [ ] [Steer the servo left and right with the joystick](https://dlab.elice.io/lxp/courses/768720/lectures/6658929/lecturepages/54716039) — Verify the analog pin mapping and physical servo travel together.

## Week 8 · Class · Keypad and double lock

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716040) — Reading or slides.
- [ ] [Explore a 2×2 keypad](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716041) — Illustrate the row and column connections.
- [ ] [Exercise 4 · Display keys A–D on LCD and serial](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716042) — Keypad and LCD libraries linked. Confirm row order and press each of the four keys.
- [ ] [Project planning, part 1](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716043) — Planning brief and written response.
- [ ] [Watch the sustainability goals video](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716044) — Video lesson. Supply the authorized media and check student playback.
- [ ] [Watch the project ideas video](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716045) — Video lesson. Supply the authorized media and check student playback.
- [ ] [Project planning, part 2](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716046) — Continue the planning exercise.
- [ ] [Work on the sensor project](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716047) — Project brief and a regular practice workspace.
- [ ] [Build a double lock with keypad, joystick, LCD, distance sensor and servo](https://dlab.elice.io/lxp/courses/768720/lectures/6658930/lecturepages/54716048) — The libraries linked. Verify D13 servo, D2/D4 ultrasound, A1–A3 joystick and keypad wiring together. Test lock and unlock states.

## Week 8 · Homework · Finish the lock

- [ ] [Complete and review the class project on the kit](https://dlab.elice.io/lxp/courses/768720/lectures/6658931/lecturepages/54716050) — Check the complete lock hardware and accept a teacher-reviewed hand-in.

## Week 9 · Midterm · 50 minutes · 100 points · one attempt

- [ ] [Q1 · 5 pts · Explain Arduino](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716051) — Use a short written answer. Open explanations may need teacher grading.
- [ ] [Q2 · 5 pts · Drag sensor names into the order shown by a diagram](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716052) — Cove now supports dragging and keyboard reordering. Confirm the diagram, teacher key and five-point award in the full exam.
- [ ] [Q3 · 5 pts · Enter two pin numbers from a diagram](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716053) — Supply the diagram and configure exact matching for the comma-separated answer without spaces.
- [ ] [Q4 · 5 pts · Write the statement configuring D9 as output](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716054) — Grade as case-sensitive short text. No board is needed.
- [ ] [Q5 · 10 pts · Write the command to light an LED on D9](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716055) — Use exact text or a pattern for allowed alternatives.
- [ ] [Q6 · 5 pts · Explain debugging](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716056) — Written answer. Check the rubric for acceptable wording.
- [ ] [Q7 · 10 pts · Write a command reading analog pin A0](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716057) — Short text with exact matching or a pattern.
- [ ] [Q8 · 10 pts · Explain mapping the range 0–1023 to 0–180](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716058) — Written response. Specify the accepted answer or have a teacher grade it.
- [ ] [Q9 · 20 pts · Count claps, print stars on the LCD and reset on clap 17](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716059) — Timed Arduino submission now works locally. Test the complete clap sequence and review the submitted sketch for 20 points.
- [ ] [Q10 · 25 pts · Build a pedestrian crossing with a distance sensor, RGB light, buzzer and barrier](https://dlab.elice.io/lxp/courses/768720/lectures/6658932/lecturepages/54716060) — Below 10 cm check green and sound. Otherwise check red and the lowered servo barrier. Timed Arduino submission now works locally. Verify the combined hardware and grade the 25-point answer.

## Week 9 · Class · ButtonKing

- [ ] [Review previous work](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716061) — Reading or discussion.
- [ ] [Introduce ButtonKing](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716062) — Use the installed TanPitch library in a code example.
- [ ] [Practice handling a button with ButtonKing](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716063) — A click callback compiled. Verify a physical press using this specific library.
- [ ] [Revisit the Serial Monitor](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716065) — USB serial messages were visible in Cove.
- [ ] [Mission 2 · Send touch events to serial with ButtonKing](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716066) — Test one event per touch with the library. The basic D5 touch check used different code.
- [ ] [Mission 3 · Show the requested LCD message on a press](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716067) — ButtonKing and the LCD compiled together. Check the message and timing.
- [ ] [Extra 1 · Print a personal message on touch](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716068) — Check the student-selected text and touch event on the kit.
- [ ] [Extra 2 · Send button output to both LCD and serial](https://dlab.elice.io/lxp/courses/768720/lectures/6658933/lecturepages/54716069) — Compare both outputs after one press.

## Week 9 · Homework · Repeat the input challenges with ButtonKing

- [ ] [Repeat the five-press and five-touch LED task with ButtonKing](https://dlab.elice.io/lxp/courses/768720/lectures/6658934/lecturepages/54716071) — Test consecutive event counts, including interrupted sequences.
- [ ] [Combine four presses and three touches with ButtonKing](https://dlab.elice.io/lxp/courses/768720/lectures/6658934/lecturepages/54716072) — Test both counters and verify one event per physical action.
- [ ] [Repeat the “System Ready” display and LED task](https://dlab.elice.io/lxp/courses/768720/lectures/6658934/lecturepages/54716073) — Verify backlight, text and light on press and touch with ButtonKing.
- [ ] [Reproduce the demonstration with ButtonKing](https://dlab.elice.io/lxp/courses/768720/lectures/6658934/lecturepages/54716074) — The library compiles. Review the video to identify the actual sequence and timing.

## Week 10 · Class · Interrupts, brightness and custom characters

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716075) — Reading or slides.
- [ ] [Introduce interrupts](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716076) — Explain how a button can trigger an event.
- [ ] [Observe the version that checks the button in a loop](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716077) — Standard digital reads work. Check when fast presses are missed.
- [ ] [Compare the interrupt-driven version](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716078) — Interrupt code linked. Compare the response with the previous version.
- [ ] [Explore PWM brightness and color](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716079) — Use a diagram and a brightness example.
- [ ] [Step D10 brightness through 0, 25, 128 and 255 each second](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716080) — PWM compiled. Verify the four levels with an LED on the required pin.
- [ ] [Create a random RGB candle effect](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716081) — Random PWM compiled. Verify the actual RGB device, channel order and visible flicker.
- [ ] [Introduce custom LCD characters](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716082) — Explain the pixel grid and character slots.
- [ ] [Draw a heart on the LCD](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716083) — Custom character creation compiled. Inspect the resulting shape on the LCD.
- [ ] [Draw a vertical bar](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716084) — Check the pixel pattern on the LCD.
- [ ] [Design a character](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716085) — Use a byte array and show the student’s symbol.
- [ ] [Display at least two custom characters](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716086) — Verify that distinct character slots render together.
- [ ] [Prepare the runner game character](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716087) — Check successive frames on the real screen.
- [ ] [Show custom symbols for random RGB values](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716088) — Random PWM and LCD character calls compiled. Check each color against its symbol.
- [ ] [Use a falling-edge button interrupt to show all symbols](https://dlab.elice.io/lxp/courses/768720/lectures/6658935/lecturepages/54716089) — Interrupts, PWM and symbols linked. Test quick presses and display updates together.

## Week 10 · Homework · LCD art and game planning

- [ ] [Reproduce a symbol from an image on the LCD](https://dlab.elice.io/lxp/courses/768720/lectures/6658936/lecturepages/54716091) — Include the supplied reference and compare the actual pixels.
- [ ] [Give the game a name](https://dlab.elice.io/lxp/courses/768720/lectures/6658936/lecturepages/54716092) — Written response.
- [ ] [Summarize the game proposal](https://dlab.elice.io/lxp/courses/768720/lectures/6658936/lecturepages/54716093) — Written response with teacher review.
- [ ] [Describe the game design in detail](https://dlab.elice.io/lxp/courses/768720/lectures/6658936/lecturepages/54716094) — Written response with teacher review.

## Week 11 · Class · Final runner game

- [ ] [Review brightness, sprites and game rules](https://dlab.elice.io/lxp/courses/768720/lectures/6658937/lecturepages/54716095) — Reading or illustrated recap.
- [ ] [Preview the game](https://dlab.elice.io/lxp/courses/768720/lectures/6658937/lecturepages/54716096) — Provide a demonstration with the authorized materials.
- [ ] [Save the RunGame_Header.h file](https://dlab.elice.io/lxp/courses/768720/lectures/6658937/lecturepages/54716097) — A sample with this exact filename compiled beside sketch.ino. Supply the actual header in the starter.
- [ ] [Review the game code and header](https://dlab.elice.io/lxp/courses/768720/lectures/6658937/lecturepages/54716098) — The title mentions RUNGAME.h. Check the exact spelling in the include and file name on Linux before distributing the starter.
- [ ] [Complete the two-row runner game](https://dlab.elice.io/lxp/courses/768720/lectures/6658937/lecturepages/54716099) — A sample linked a header, LCD sprites, button interrupt and serial. Compile the actual game and check input, animation, collision and restart on the kit.

## Extra · Unpublished · Optional projects outside the current course count

- [ ] [Opening activity](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716101) — Reading or slides.
- [ ] [Plan an independent project](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716102) — Written response.
- [ ] [Develop the project story](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716103) — Written response.
- [ ] [Hand in planning materials](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716104) — Confirm whether students must attach documents. A typed proposal can use a written response.
- [ ] [Build an original Arduino project](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716105) — The workspace is available. Check libraries and file types for the chosen project.
- [ ] [Review the project code](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716106) — Use a code discussion or teacher feedback.
- [ ] [Watch a handwashing timer demo](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716107) — Provide the approved video.
- [ ] [Study the timer sample](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716108) — Check the sample sketch and its required hardware before assigning it.
- [ ] [Study temperature and humidity with colored LEDs](https://dlab.elice.io/lxp/courses/768720/lectures/6658938/lecturepages/54716110) — DHT and LED code are available. Verify this example’s specific LED type and hardware.
