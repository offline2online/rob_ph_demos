<?php
/**
 * The three designed layouts for a question near the top of a page (28 Dec 2026, ticket 4D9SNyNGOEJFy1ouasHn): split, answer tiles and
 * step tiles. ph-website/README.md -> "Questions in the top half of a page". Styles: enhance.css, ".ph-ans". One markup, made here only:
 * a snippet that prints a section calls these functions, and a page tool gets the same markup as an Elementor element from
 * tools/answer-layouts.mjs, which runs this file.
 *
 * Every function takes the question and answer AS PUBLISHED and prints each word once, in order. Nothing is shortened or reworded: an
 * answer too long for a tile is divided at a sentence end, its opening on the tile and the rest straight after it in a <details>, so the
 * page's words equal the FAQPage / HowTo JSON-LD, the ?format=md twin and /llms.txt. The step number and the "Read the full answer" label
 * are drawn by the stylesheet (the label is also the control's accessible name), so neither adds a word to the twin.
 *
 * Questions and eyebrows are plain text (escaped here). Answers are the page's own HTML, already escaped (faq_answer_html(), Elementor
 * text). Pure functions, no WordPress; tests/answer-layouts.test.mjs.
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/** Material Symbols Outlined (weight 400), Apache License 2.0, Google: name => path, drawn in viewBox "0 -960 960 960". */
const ANS_ICONS = array(
	'storefront' => 'M840-519v339q0 24-18 42t-42 18H179q-24 0-42-18t-18-42v-339q-28-24-37-59t2-70l43-135q8-27 28-42t46-15h553q28 0 49 15.5t29 41.5l44 135q11 35 1.5 70T840-519Zm-270-31q29 0 49-19t16-46l-25-165H510v165q0 26 17 45.5t43 19.5Zm-187 0q28 0 47.5-19t19.5-46v-165H350l-25 165q-4 26 14 45.5t44 19.5Zm-182 0q24 0 41.5-16.5T263-607l26-173H189l-46 146q-10 31 8 57.5t50 26.5Zm557 0q32 0 50.5-26t8.5-58l-46-146H671l26 173q3 24 20.5 40.5T758-550ZM179-180h601v-311q1 1-6.5 1H758q-25 0-47.5-10.5T666-533q-16 20-40 31.5T573-490q-30 0-51.5-8.5T480-527q-15 18-38 27.5t-52 9.5q-31 0-55-11t-41-32q-24 21-47 32t-46 11h-13.5q-6.5 0-8.5-1v311Zm601 0H179h601Z',
	'local_gas_station' => 'M160-120v-660q0-24 18-42t42-18h269q24 0 42 18t18 42v288h65q20.63 0 35.31 14.69Q664-462.63 664-442v219q0 21.68 15.5 36.34Q695-172 717-172t37.5-14.66Q770-201.32 770-223v-295q-11 6-23 9t-24 3q-39.48 0-66.74-27.26Q629-560.52 629-600q0-31.61 18-56.81Q665-682 695-690l-95-95 36-35 153 153q14 14 22.5 30.5T820-600v377q0 43.26-29.82 73.13-29.81 29.87-73 29.87Q674-120 644-149.87q-30-29.87-30-73.13v-219h-65v322H160Zm60-432h269v-228H220v228Zm503-4q18 0 31-13t13-31q0-18-13-31t-31-13q-18 0-31 13t-13 31q0 18 13 31t31 13ZM220-180h269v-312H220v312Zm269 0H220h269Z',
	'shopping_cart' => 'M236-102.21q-21-21.21-21-51T236.21-204q21.21-21 51-21T338-203.79q21 21.21 21 51T337.79-102q-21.21 21-51 21T236-102.21Zm400 0q-21-21.21-21-51T636.21-204q21.21-21 51-21T738-203.79q21 21.21 21 51T737.79-102q-21.21 21-51 21T636-102.21ZM235-741l110 228h288l125-228H235Zm-30-60h589.07q22.97 0 34.95 21 11.98 21-.02 42L694-495q-11 19-28.56 30.5T627-453H324l-56 104h491v60H277q-42 0-60.5-28t.5-63l64-118-152-322H51v-60h117l37 79Zm140 288h288-288Z',
	'local_pharmacy' => 'M120-120v-60l87-255-87-255v-60h527l62-170 68 27-52 143h115v60l-88 255 88 255v60H120Zm332-161h60v-124h124v-60H512v-124h-60v124H328v60h124v124ZM182-180h596l-88-255 88-255H182l88 255-88 255Zm298-255Z',
	'restaurant' => 'M285-80v-368q-52-11-88.5-52.5T160-600v-280h60v280h65v-280h60v280h65v-280h60v280q0 58-36.5 99.5T345-448v368h-60Zm415 0v-320H585v-305q0-79 48-127t127-48v800h-60Z',
	'sports_bar' => 'M310-180h300v-430h-90q-28 0-47 15.5T430-552q-26 29-57 51t-63 30v291Zm-60 60v-352q-52-14-91-53t-39-95q0-53 30.5-94.5T229-772q23-48 68.5-78T400-880q35 0 65.5 12t55.5 33q10-2 19-3.5t20-1.5q66 0 113 47t47 113q0 22-9 44t-23 36h92q25 0 42.5 17.5T840-540v280q0 25-17.5 42.5T780-200H670v80H250Zm-70-500q0 38 31 64t69 26q32 0 58-17.5t53-50.5q23-28 55-50t74-22h140q0-45-26.5-77.5T560-780q-18 0-35.5 5.5L507-769l-19-16q-18-16-41-25.5t-47-9.5q-35 0-67 18t-47 50l-14 30-32 11q-26 9-43 36t-17 55Zm490 360h110v-280H670v280Zm-360 80h300-300Z',
	'checkroom' => 'M110-160q-13 0-21.5-8.5T80-190q0-7 3-13t9-11l358-281v-55q0-12 8.5-21t20.5-9q34 0 57.5-23.5T560-661q0-33-23.5-56T480-740q-33 0-56.5 23.5T400-660h-60q0-58 41-99t99-41q58 0 99 40.5t41 98.5q0 49-31 86.5T510-523v28l358 281q6 5 9 11t3 13q0 13-8.5 21.5T850-160H110Zm90-60h560L480-443 200-220Z',
	'account_balance' => 'M212-241v-339h60v339h-60Zm242 0v-339h60v339h-60ZM80-121v-60h800v60H80Zm608-120v-339h60v339h-60ZM80-640v-53l400-228 400 228v53H80Zm134-60h532-532Zm0 0h532L480-852 214-700Z',
	'mobile' => 'M260-40q-24.75 0-42.37-17.63Q200-75.25 200-100v-760q0-24 18-42t42-18h438q24.75 0 42.38 17.62Q758-884.75 758-860v150q18 3 30 16.95 12 13.96 12 31.63V-587q0 19-12 33t-30 17v437q0 24.75-17.62 42.37Q722.75-40 698-40H260Zm0-60h438v-760H260v760Zm0 0v-760 760Zm240-629q9-9 9-21t-9-21q-9-9-21-9t-21 9q-9 9-9 21t9 21q9 9 21 9t21-9Z',
	'campaign' => 'M730-450v-60h150v60H730Zm50 290-121-90 36-48 121 90-36 48Zm-82-503-36-48 118-89 36 48-118 89ZM210-200v-160h-70q-24.75 0-42.37-17.63Q80-395.25 80-420v-120q0-24.75 17.63-42.38Q115.25-600 140-600h180l200-120v480L320-360h-50v160h-60Zm250-146v-268l-124 74H140v120h196l124 74Zm100 0v-268q27 24 43.5 58.5T620-480q0 41-16.5 75.5T560-346ZM300-480Z',
	'shield_lock' => 'M480-81q-140-35-230-162.5T160-523v-238l320-120 320 120v238q0 152-90 279.5T480-81Zm0-62q115-38 187.5-143.5T740-523v-196l-260-98-260 98v196q0 131 72.5 236.5T480-143Zm0-337Zm-90 160h180q13 0 21.5-8.5T600-350v-140q0-13-8.5-21.5T570-520h-10v-40q0-33-23.5-56.5T480-640q-33 0-56.5 23.5T400-560v40h-10q-13 0-21.5 8.5T360-490v140q0 13 8.5 21.5T390-320Zm40-200v-40q0-20 15-33.5t35-13.5q20 0 35 13.5t15 33.5v40H430Z',
	'lock' => 'M220-80q-24.75 0-42.37-17.63Q160-115.25 160-140v-434q0-24.75 17.63-42.38Q195.25-634 220-634h70v-96q0-78.85 55.61-134.42Q401.21-920 480.11-920q78.89 0 134.39 55.58Q670-808.85 670-730v96h70q24.75 0 42.38 17.62Q800-598.75 800-574v434q0 24.75-17.62 42.37Q764.75-80 740-80H220Zm0-60h520v-434H220v434Zm314.5-162.03Q557-324.06 557-355q0-30-22.67-54.5t-54.5-24.5q-31.83 0-54.33 24.5t-22.5 55q0 30.5 22.67 52.5t54.5 22q31.83 0 54.33-22.03ZM350-634h260v-96q0-54.17-37.88-92.08-37.88-37.92-92-37.92T388-822.08q-38 37.91-38 92.08v96ZM220-140v-434 434Z',
	'key' => 'M232-432q-20-20-20-48t20-48q20-20 48-20t48 20q20 20 20 48t-20 48q-20 20-48 20t-48-20Zm48 192q-100 0-170-70T40-480q0-100 70-170t170-70q72 0 126 34t85 103h356l113 113-167 153-88-64-88 64-75-60h-51q-25 60-78.5 98.5T280-240Zm0-60q58 0 107-38.5t63-98.5h114l54 45 88-63 82 62 85-79-51-51H450q-12-56-60-96.5T280-660q-75 0-127.5 52.5T100-480q0 75 52.5 127.5T280-300Z',
	'login' => 'M481-120v-60h299v-600H481v-60h299q24 0 42 18t18 42v600q0 24-18 42t-42 18H481Zm-55-185-43-43 102-102H120v-60h363L381-612l43-43 176 176-174 174Z',
	'cloud' => 'M251-160q-88 0-149.5-61.5T40-371q0-78 50-137t127-71q20-97 94-158.5T482-799q112 0 189 81.5T748-522v24q72-2 122 46.5T920-329q0 69-50 119t-119 50H251Zm0-60h500q45 0 77-32t32-77q0-45-32-77t-77-32h-63v-84q0-91-61-154t-149-63q-88 0-149.5 63T267-522h-19q-62 0-105 43.5T100-371q0 63 44 107t107 44Zm229-260Z',
	'dns' => 'M286.88-717q-20.88 0-35.38 14.62-14.5 14.62-14.5 35.5 0 20.88 14.62 35.38 14.62 14.5 35.5 14.5 20.88 0 35.38-14.62 14.5-14.62 14.5-35.5 0-20.88-14.62-35.38-14.62-14.5-35.5-14.5Zm0 414q-20.88 0-35.38 14.62-14.5 14.62-14.5 35.5 0 20.88 14.62 35.38 14.62 14.5 35.5 14.5 20.88 0 35.38-14.62 14.5-14.62 14.5-35.5 0-20.88-14.62-35.38-14.62-14.5-35.5-14.5ZM154-839h651q16 0 25.5 9.5t9.5 25.81V-535q0 17.42-9.5 29.21T805-494H154q-15 0-24.5-11.79T120-535v-268.69q0-16.31 9.5-25.81T154-839Zm26 60v225h600v-225H180Zm-26 353h647q15 0 27 12.5t12 28.53V-121q0 20-12 30.5T801-80H159q-16 0-27.5-10.5T120-121v-263.97q0-16.03 9.5-28.53T154-426Zm26 60v226h600v-226H180Zm0-413v225-225Zm0 413v226-226Z',
	'verified_user' => 'm436-347 228-228-42-41-183 183-101-101-44 44 142 143Zm44 266q-140-35-230-162.5T160-523v-238l320-120 320 120v238q0 152-90 279.5T480-81Zm0-62q115-38 187.5-143.5T740-523v-196l-260-98-260 98v196q0 131 72.5 236.5T480-143Zm0-337Z',
	'visibility_off' => 'm629-419-44-44q26-71-27-118t-115-24l-44-44q17-11 38-16t43-5q71 0 120.5 49.5T650-500q0 22-5.5 43.5T629-419Zm129 129-40-40q49-36 85.5-80.5T857-500q-50-111-150-175.5T490-740q-42 0-86 8t-69 19l-46-47q35-16 89.5-28T485-800q143 0 261.5 81.5T920-500q-26 64-67 117t-95 93Zm58 226L648-229q-35 14-79 21.5t-89 7.5q-146 0-265-81.5T40-500q20-52 55.5-101.5T182-696L56-822l42-43 757 757-39 44ZM223-654q-37 27-71.5 71T102-500q51 111 153.5 175.5T488-260q33 0 65-4t48-12l-64-64q-11 5-27 7.5t-30 2.5q-70 0-120-49t-50-121q0-15 2.5-30t7.5-27l-97-97Zm305 142Zm-116 58Z',
	'tv' => 'M330-120v-80H140q-24 0-42-18t-18-42v-520q0-24 18-42t42-18h680q24 0 42 18t18 42v520q0 24-18 42t-42 18H630v80H330ZM140-260h680v-520H140v520Zm0 0v-520 520Z',
	'checklist' => 'M222-214 80-356l42-42 100 99 179-179 42 43-221 221Zm0-320L80-676l42-42 100 99 179-179 42 43-221 221Zm298 244v-60h360v60H520Zm0-320v-60h360v60H520Z',
	'person_search' => 'M440.5-500Q378-500 334-544.06 290-588.13 290-650q0-63 44.06-106.5Q378.13-800 440-800q63 0 106.5 43.5t43.5 106q0 62.5-43.5 106.5t-106 44Zm-.5-60q38 0 64-26.44T530-650q0-38-26-64t-63.5-26q-37.5 0-64 26T350-650.5q0 37.5 26.44 64T440-560ZM898-20 758-160q-23 17-47.5 23.5t-50.07 6.5q-71.01 0-120.72-49.62Q490-229.24 490-300.12t49.62-120.38q49.62-49.5 120.5-49.5t120.38 49.71Q830-370.58 830-299.57q0 25.57-6.5 50.07T800-202L940-62l-42 42ZM738.5-221.5Q770-253 770-300t-31.5-78.5Q707-410 660-410t-78.5 31.5Q550-347 550-300t31.5 78.5Q613-190 660-190t78.5-31.5ZM120-160v-94q0-37 17.5-63t50.5-43q47-23 122.5-43.5T464-419q-8 13-15 28.5T438-360q-78-1-136 18.5T212-306q-14 8-23 21.5t-9 30.5v34h258q11 17 20 31.5t20 28.5H120Zm320-490Zm-2 430Z',
	'wand_stars' => 'm162-121-42-42 326-326-185-46 192-120-16-225 173 145 209-84-85 209 146 173-226-17-119 192-46-185-327 326Zm25-544-67-67 68-68 67 67-68 68Zm372 251 63-102 120 9-78-92 45-111-111 45-92-78 9 120-102 64 117 29 29 116Zm174 294-67-68 67-67 67 68-67 67ZM578-579Z',
	'smart_toy' => 'M147-376q-45 0-76-31.21T40-483q0-44.58 31.21-75.79Q102.42-590 147-590v-123q0-24 18-42t42-18h166q0-45 31-76t76-31q45 0 76 31.21T587-773h166q24 0 42 18t18 42v123q45 0 76 31.21T920-483q0 44.58-31.21 75.79Q857.58-376 813-376v196q0 24-18 42t-42 18H207q-24 0-42-18t-18-42v-196Zm224.5-111.74q11.5-11.73 11.5-28.5 0-16.76-11.74-28.26-11.73-11.5-28.5-11.5-16.76 0-28.26 11.74-11.5 11.73-11.5 28.5 0 16.76 11.74 28.26 11.73 11.5 28.5 11.5 16.76 0 28.26-11.74Zm274 0q11.5-11.73 11.5-28.5 0-16.76-11.74-28.26-11.73-11.5-28.5-11.5-16.76 0-28.26 11.74-11.5 11.73-11.5 28.5 0 16.76 11.74 28.26 11.73 11.5 28.5 11.5 16.76 0 28.26-11.74ZM312-285h336v-60H312v60ZM207-180h546v-533H207v533Zm273-267Z',
	'compare_arrows' => 'm317-160-42-42 121-121H80v-60h316L275-504l42-42 193 193-193 193Zm326-254L450-607l193-193 42 42-121 121h316v60H564l121 121-42 42Z',
	'help' => 'M511-258q11-11 11-27t-11-27q-11-11-27-11t-27 11q-11 11-11 27t11 27q11 11 27 11t27-11Zm-62-135h59q0-26 6.5-47.5T555-490q31-26 44-51t13-55q0-53-34.5-85T486-713q-49 0-86.5 24.5T345-621l53 20q11-28 33-43.5t52-15.5q34 0 55 18.5t21 47.5q0 22-13 41.5T508-512q-30 26-44.5 51.5T449-393Zm31 313q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-83 31.5-156t86-127Q252-817 325-848.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 82-31.5 155T763-197.5q-54 54.5-127 86T480-80Zm0-60q142 0 241-99.5T820-480q0-142-99-241t-241-99q-141 0-240.5 99T140-480q0 141 99.5 240.5T480-140Zm0-340Z',
	'bar_chart' => 'M660-160v-280h140v280H660Zm-250 0v-640h140v640H410Zm-250 0v-440h140v440H160Z',
	'payments' => 'M540-420q-50 0-85-35t-35-85q0-50 35-85t85-35q50 0 85 35t35 85q0 50-35 85t-85 35ZM220-280q-24.75 0-42.37-17.63Q160-315.25 160-340v-400q0-24.75 17.63-42.38Q195.25-800 220-800h640q24.75 0 42.38 17.62Q920-764.75 920-740v400q0 24.75-17.62 42.37Q884.75-280 860-280H220Zm100-60h440q0-42 29-71t71-29v-200q-42 0-71-29t-29-71H320q0 42-29 71t-71 29v200q42 0 71 29t29 71Zm480 180H100q-24.75 0-42.37-17.63Q40-195.25 40-220v-460h60v460h700v60ZM220-340v-400 400Z',
	'handshake' => 'M475-140q5 0 11.5-2.5T497-149l337-338q13-13 19.5-29.67Q860-533.33 860-550q0-17-6.5-34T834-614L654-794q-13-13-30-19.5t-34-6.5q-16.67 0-33.33 6.5Q540-807 527-794l-18 18 81 82q13 14 23 32.5t10 40.5q0 38-29.5 67T526-525q-25 0-41.5-7.5t-30.19-21.34L381-627 200-446q-5 5-7 10.53-2 5.52-2 11.84 0 12.63 8.5 21.13 8.5 8.5 21.17 8.5 6.33 0 11.83-3t9.5-7l138-138 42 42-137 137q-5 5-7 11t-2 12q0 12 9 21t21 9q6 0 11.5-2.5t9.5-6.5l138-138 42 42-137 137q-4 4-6.5 10.33-2.5 6.34-2.5 12.67 0 12 9 21t21 9q6 0 11-2t10-7l138-138 42 42-138 138q-5 5-7 11t-2 11q0 14 8 22t22 8Zm.06 60Q442-80 416-104.5t-31-60.62Q351-170 328-193t-28-57q-34-5-56.5-28.5T216-335q-37-5-61-30t-24-60q0-17 6.72-34.05Q144.45-476.1 157-489l224-224 110 110q8 8 17.33 12.5 9.34 4.5 18.67 4.5 13 0 24.5-11.5t11.5-24.65q0-5.85-3.5-13.35T548-651L405-794q-13-13-30-19.5t-34-6.5q-16.67 0-33.33 6.5-16.67 6.5-29.61 19.36L126-642q-14 14-19.5 29.5t-6.5 35q-1 19.5 7.5 38T128-506l-43 43q-20-22-32.5-53T40-579q0-30 11.5-57.5T84-685l151-151q22-22 49.79-32.5 27.8-10.5 57-10.5 29.21 0 56.71 10.5T448-836l18 18 18-18q22-22 49.79-32.5 27.8-10.5 57-10.5 29.21 0 56.71 10.5T697-836l179 179q22 22 33 50.03 11 28.04 11 57 0 28.97-11 56.47T876-444L539-107q-13 13-29.53 20t-34.41 7ZM377-626Z',
	'schedule' => 'm627-287 45-45-159-160v-201h-60v225l174 181ZM480-80q-82 0-155-31.5t-127.5-86Q143-252 111.5-325T80-480q0-82 31.5-155t86-127.5Q252-817 325-848.5T480-880q82 0 155 31.5t127.5 86Q817-708 848.5-635T880-480q0 82-31.5 155t-86 127.5Q708-143 635-111.5T480-80Zm0-400Zm0 340q140 0 240-100t100-240q0-140-100-240T480-820q-140 0-240 100T140-480q0 140 100 240t240 100Z',
	'location_on' => 'M529.5-510.5Q550-531 550-560t-20.5-49.5Q509-630 480-630t-49.5 20.5Q410-589 410-560t20.5 49.5Q451-490 480-490t49.5-20.5ZM480-159q133-121 196.5-219.5T740-552q0-118-75.5-193T480-820q-109 0-184.5 75T220-552q0 75 65 173.5T480-159Zm0 79Q319-217 239.5-334.5T160-552q0-150 96.5-239T480-880q127 0 223.5 89T800-552q0 100-79.5 217.5T480-80Zm0-480Z',
	'groups' => 'M0-240v-53q0-38.57 41.5-62.78Q83-380 150.38-380q12.16 0 23.39.5t22.23 2.15q-8 17.35-12 35.17-4 17.81-4 37.18v65H0Zm240 0v-65q0-32 17.5-58.5T307-410q32-20 76.5-30t96.5-10q53 0 97.5 10t76.5 30q32 20 49 46.5t17 58.5v65H240Zm540 0v-65q0-19.86-3.5-37.43T765-377.27q11-1.73 22.17-2.23 11.17-.5 22.83-.5 67.5 0 108.75 23.77T960-293v53H780Zm-480-60h360v-6q0-37-50.5-60.5T480-390q-79 0-129.5 23.5T300-305v5ZM149.57-410q-28.57 0-49.07-20.56Q80-451.13 80-480q0-29 20.56-49.5Q121.13-550 150-550q29 0 49.5 20.5t20.5 49.93q0 28.57-20.5 49.07T149.57-410Zm660 0q-28.57 0-49.07-20.56Q740-451.13 740-480q0-29 20.56-49.5Q781.13-550 810-550q29 0 49.5 20.5t20.5 49.93q0 28.57-20.5 49.07T809.57-410ZM480-480q-50 0-85-35t-35-85q0-51 35-85.5t85-34.5q51 0 85.5 34.5T600-600q0 50-34.5 85T480-480Zm.35-60Q506-540 523-557.35t17-43Q540-626 522.85-643t-42.5-17q-25.35 0-42.85 17.15t-17.5 42.5q0 25.35 17.35 42.85t43 17.5ZM480-300Zm0-300Z',
	'engineering' => 'M42-120v-92q0-34 16-56.5t45-36.5q54-26 115.5-43T358-365q78 0 139.5 17T613-305q29 14 45 36.5t16 56.5v92H42Zm60-60h512v-32q0-15-8.5-24.5T585-251q-43-19-96-36.5T358-305q-78 0-131 17.5T131-251q-12 5-20.5 14.5T102-212v32Zm148-288q-42-43-42-107h-10q-8 0-14-6t-6-14q0-8 6-14t14-6h10q0-40 20-72t52-52v39q0 6 4.5 10.5T295-685q7 0 11-4.5t4-10.5v-52q8-2 22-3.5t27-1.5q13 0 27 1.5t22 3.5v52q0 6 4 10.5t11 4.5q6 0 10.5-4.5T438-700v-39q32 20 51 52t19 72h10q8 0 14 6t6 14q0 8-6 14t-14 6h-10q0 64-42 107t-108 43q-66 0-108-43Zm174-42q24-25 24-65H268q0 40 24 65t66 25q42 0 66-25Zm236 149-2-29q-7-4-14.5-9T630-409l-26 14-22-32 26-19q-2-4-2-7.5v-15q0-3.5 2-7.5l-26-19 22-32 26 14 14-10q7-5 14-9l2-29h40l2 29q7 4 14 9l14 10 26-14 22 32-26 19q2 4 2 7.5v15q0 3.5-2 7.5l26 19-22 32-26-14q-6 5-13.5 10t-14.5 9l-2 29h-40Zm47-73q11-11 11-27t-11-27q-11-11-27-11t-27 11q-11 11-11 27t11 27q11 11 27 11t27-11Zm61-144-9-35q-10-4-20.5-11T721-639l-44 16-20-35 35-28q-2-5-3.5-11t-1.5-12q0-6 1.5-12t3.5-11l-35-28 20-35 44 16q7-8 17.5-15.5T759-805l9-35h38l9 35q10 3 20.5 10.5T853-779l44-16 20 35-35 28q2 5 3.5 11t1.5 12q0 6-1.5 12t-3.5 11l35 28-20 35-44-16q-7 8-17.5 15T815-613l-9 35h-38Zm60.5-89.5Q845-684 845-709t-16.5-41.5Q812-767 787-767t-41.5 16.5Q729-734 729-709t16.5 41.5Q762-651 787-651t41.5-16.5ZM358-180Z',
	'rocket_launch' => 'm187-551 106 45q18-36 38.5-71t43.5-67l-79-16-109 109Zm154 81 133 133q57-26 107-59t81-64q81-81 119-166t41-192q-107 3-192 41T464-658q-31 31-64 81t-59 107Zm209-145.5q0-29.5 20-49.5t49.5-20q29.5 0 49.5 20t20 49.5q0 29.5-20 49.5t-49.5 20q-29.5 0-49.5-20t-20-49.5Zm5 432.5 109-109-16-79q-32 23-67 43.5T510-289l45 106Zm326-694q9 136-34 248T705-418l-2 2-2 2 22 110q3 15-1.5 29T706-250L535-78l-85-198-170-170-198-85 172-171q11-11 25-15.5t29-1.5l110 22q1-1 2-1.5t2-1.5q99-99 211-142.5T881-877ZM149-325q35-35 85.5-35.5T320-326q35 35 34.5 85.5T319-155q-26 26-80.5 43T75-80q15-109 31.5-164t42.5-81Zm42 43q-14 15-25 47t-19 82q50-8 82-19t47-25q19-17 19.5-42.5T278-284q-19-18-44.5-17.5T191-282Z',
	'hub' => 'M153-73q-33-33-33-81t33.25-81q33.25-33 80.75-33 14 0 24.5 2.5T280-258l85-106q-19-23-29-52.5t-5-61.5l-121-41q-15 25-39.5 39T114-466q-47.5 0-80.75-33.25T0-580q0-47.5 33.25-80.75T114-694q47.5 0 80.75 33.25T228-580v4l122 42q18-32 43.5-49t56.5-24v-129q-39-11-61.5-43T366-846q0-47.5 33-80.75T480-960q48 0 81 33.25T594-846q0 35-23 67t-61 43v129q31 7 57 24t44 49l121-42v-4q0-47.5 33.25-80.75T846-694q47.5 0 80.75 33T960-580q0 48-33.25 81T846-466q-32 0-57-14t-39-39l-121 41q5 32-4.5 61.5T595-364l85 106q11-5 21.5-7.5t24.06-2.5Q774-268 807-235t33 81q0 48-33 81t-81 33q-48 0-81-33.25T612-154q0-20 5.5-36t15.5-31l-85-106q-32.13 17-68.56 17Q443-310 411-327l-84 107q10 15 15.5 30.5T348-154q0 47.5-33 80.75T234-40q-48 0-81-33Zm-38.96-453q22.96 0 38.46-15.54 15.5-15.53 15.5-38.5 0-22.96-15.54-38.46-15.53-15.5-38.5-15.5Q91-634 75.5-618.46 60-602.93 60-579.96 60-557 75.54-541.5q15.53 15.5 38.5 15.5ZM272.5-115.54q15.5-15.53 15.5-38.5 0-22.96-15.54-38.46-15.53-15.5-38.5-15.5-22.96 0-38.46 15.54-15.5 15.53-15.5 38.5 0 22.96 15.54 38.46 15.53 15.5 38.5 15.5 22.96 0 38.46-15.54Zm246-692q15.5-15.53 15.5-38.5 0-22.96-15.54-38.46-15.53-15.5-38.5-15.5-22.96 0-38.46 15.54-15.5 15.53-15.5 38.5 0 22.96 15.54 38.46 15.53 15.5 38.5 15.5 22.96 0 38.46-15.54ZM480.5-370q37.5 0 63.5-26.5t26-64q0-37.5-26.1-63.5T480-550q-37 0-63.5 26.1T390-460q0 37 26.5 63.5t64 26.5Zm284 254.46q15.5-15.53 15.5-38.5 0-22.96-15.54-38.46-15.53-15.5-38.5-15.5-22.96 0-38.46 15.54-15.5 15.53-15.5 38.5 0 22.96 15.54 38.46 15.53 15.5 38.5 15.5 22.96 0 38.46-15.54Zm120-426q15.5-15.53 15.5-38.5 0-22.96-15.54-38.46-15.53-15.5-38.5-15.5-22.96 0-38.46 15.54-15.5 15.53-15.5 38.5 0 22.96 15.54 38.46 15.53 15.5 38.5 15.5 22.96 0 38.46-15.54ZM480-846ZM114-580Zm366 120Zm366-120ZM234-154Zm492 0Z',
);
/** The eyebrow, number and icon colour: the accent of the page the section is on. */
const ANS_TONES = array( 'orange', 'pink', 'green', 'blue' );
/**
 * A page's own content width in px at a 1440px window: 1160 (industry pages), 1216 (Run Your Own RMN), 1260 (the White Label page, whose
 * content runs to 90px from the window's edges at any width) or 1280 (the feature pages). 1216 and 1260 also carry their page's H2 style.
 */
const ANS_WIDTHS = array( 1160, 1216, 1260, 1280 );
/** The longest opening a tile shows, in characters of text; the first sentence is always shown whole. */
const ANS_OPENING = 220;

function ans_esc( $s ) {
	return htmlspecialchars( (string) $s, ENT_QUOTES, 'UTF-8' );
}

function ans_icon( $name ) {
	$name = isset( ANS_ICONS[ $name ] ) ? $name : 'help';
	return '<span class="ph-ans-ic" aria-hidden="true"><svg viewBox="0 -960 960 960" width="24" height="24" fill="currentColor" focusable="false"><path d="' . ANS_ICONS[ $name ] . '"/></svg></span>';
}

/**
 * An answer divided for a tile: [ opening html, rest html ]. The opening is the first paragraph, cut after the last whole sentence that
 * fits in $max characters (never inside a link or bold text, never after "e.g." and the like). opening + rest is the answer, word for word.
 */
function ans_opening( $html, $max = ANS_OPENING ) {
	$html = trim( (string) $html );
	if ( 1 !== preg_match( '#^<p[^>]*>(.*?)</p>\s*#is', $html, $m ) ) {
		// Not a paragraph first: plain text is one paragraph; a list or a table stays whole.
		return 1 === preg_match( '#<(?:p|ul|ol|table|div|h[1-6])\b#i', $html ) ? array( $html, '' ) : ( '' === $html ? array( '', '' ) : ans_opening( '<p>' . $html . '</p>', $max ) );
	}
	$first = trim( $m[1] );
	$after = trim( substr( $html, strlen( $m[0] ) ) );
	$len   = function ( $h ) {
		$t = html_entity_decode( strip_tags( $h ), ENT_QUOTES, 'UTF-8' );
		return function_exists( 'mb_strlen' ) ? mb_strlen( $t, 'UTF-8' ) : strlen( $t );
	};
	if ( $len( $first ) <= $max ) {
		return array( '<p>' . $first . '</p>', $after );
	}
	$cut = 0;
	preg_match_all( '/[.!?](?:<\/[a-z]+>)*(\s+)(?=(?:<[a-z][^>]*>)*[A-Z0-9])/', $first, $ends, PREG_OFFSET_CAPTURE );
	foreach ( $ends[1] as $e ) {
		$head = substr( $first, 0, $e[1] );
		$open = preg_match_all( '#<(?!br\b)[a-z][^>]*>#i', $head ) - preg_match_all( '#</[a-z][^>]*>#i', $head );
		if ( 0 !== $open || 1 === preg_match( '/\b(?:e\.g|i\.e|vs|etc|approx|no|st)\.$/i', strip_tags( $head ) ) ) {
			continue;
		}
		if ( $cut && $len( $head ) > $max ) {
			break;
		}
		$cut = $e[1];
	}
	if ( ! $cut ) {
		return array( '<p>' . $first . '</p>', $after );
	}
	return array( '<p>' . substr( $first, 0, $cut ) . '</p>', '<p>' . ltrim( substr( $first, $cut ) ) . '</p>' . $after );
}

/** The section's opening tag. $o: id, tone, width, paper (the light grey band), and the class of the layout. */
function ans_open( $layout, $hid, array $o ) {
	$tone  = in_array( $o['tone'] ?? '', ANS_TONES, true ) ? $o['tone'] : 'orange';
	$width = in_array( (int) ( $o['width'] ?? 0 ), ANS_WIDTHS, true ) ? (int) $o['width'] : 1160;
	return '<section class="ph-ans ph-ans-' . $layout . ' ph-ans-t-' . $tone . ( 1160 === $width ? '' : ' ph-ans-w' . $width ) . ( empty( $o['paper'] ) ? '' : ' ph-ans-paper' ) . ( empty( $o['flip'] ) ? '' : ' ph-ans-flip' ) . '"'
		. ( empty( $o['id'] ) ? '' : ' id="' . ans_esc( $o['id'] ) . '"' ) . ' aria-labelledby="' . ans_esc( $hid ) . '"><div class="ph-ans-wrap">';
}

function ans_heading( $hid, array $o ) {
	return ( empty( $o['eyebrow'] ) ? '' : '<p class="ph-ans-eyebrow">' . ans_esc( $o['eyebrow'] ) . '</p>' ) . '<h2 class="ph-ans-h" id="' . ans_esc( $hid ) . '">' . ans_esc( $o['heading'] ) . '</h2>';
}

/** The heading's id: `hid` when the page already links to one (ph-ind-howto-h), else from the section's id or its words. */
function ans_hid( array $o ) {
	return ! empty( $o['hid'] ) ? $o['hid'] : ( ! empty( $o['id'] ) ? $o['id'] . '-h' : 'ph-ans-' . substr( md5( $o['heading'] ), 0, 8 ) );
}

/**
 * Split: the question and its answer beside an image. $o: heading (the question), html (the answer), eyebrow, img [ src, alt, w, h ]
 * or figure (HTML: an inline diagram), flip (image on the left; alternate down the page), below (HTML at full width under the two columns:
 * the answer's table or detail), id, hid, tone, width, paper.
 */
function ans_split_html( array $o ) {
	$hid   = ans_hid( $o );
	$media = ! empty( $o['img'] )
		? '<img src="' . ans_esc( $o['img'][0] ) . '" alt="' . ans_esc( $o['img'][1] ) . '" width="' . (int) $o['img'][2] . '" height="' . (int) $o['img'][3] . '" loading="lazy" decoding="async">'
		: (string) ( $o['figure'] ?? '' );
	return ans_open( 'split', $hid, $o ) . '<div class="ph-ans-row"><div class="ph-ans-copy">' . ans_heading( $hid, $o ) . '<div class="ph-ans-body">' . $o['html'] . '</div></div>'
		. '<div class="ph-ans-media">' . $media . '</div></div>'
		. ( empty( $o['below'] ) ? '' : '<div class="ph-ans-below">' . $o['below'] . '</div>' ) . '</div></section>';
}

/**
 * Answer tiles: one section heading, then 3 or 4 equal cards. $o: heading, eyebrow, id, hid, tone, width, paper, and items, each [ q, html,
 * icon (ANS_ICONS), id, href ]. A long answer shows its opening; the rest is in the card's <details>, or, with href (the anchor of the
 * full answer further down the page), behind a link to it.
 */
function ans_tiles_html( array $o ) {
	$hid = ans_hid( $o );
	$h   = ans_open( 'tiles', $hid, $o ) . '<div class="ph-ans-head">' . ans_heading( $hid, $o ) . '</div><div class="ph-ans-grid ph-ans-g' . count( $o['items'] ) . '">';
	foreach ( $o['items'] as $it ) {
		list( $opening, $rest ) = ans_opening( $it['html'] );
		$label = ans_esc( 'Read the full answer: ' . $it['q'] );
		$h    .= '<div class="ph-ans-card"' . ( empty( $it['id'] ) ? '' : ' id="' . ans_esc( $it['id'] ) . '"' ) . '>' . ans_icon( $it['icon'] ?? '' ) . '<h3 class="ph-ans-card-h">' . ans_esc( $it['q'] ) . '</h3><div class="ph-ans-body">' . $opening . '</div>';
		if ( ! empty( $it['href'] ) ) {
			$h .= '<a class="ph-ans-more" href="' . ans_esc( $it['href'] ) . '" aria-label="' . $label . '"></a>';
		} elseif ( '' !== $rest ) {
			$h .= '<details class="ph-ans-full"><summary class="ph-ans-more" aria-label="' . $label . '"></summary><div class="ph-ans-body">' . $rest . '</div></details>';
		}
		$h .= '</div>';
	}
	return $h . '</div></div></section>';
}

/**
 * Step tiles: a "how do I" question and its steps as numbered cards. $o: heading, eyebrow, id, hid, tone, width, paper, intro (HTML under the
 * heading: the direct answer), after (HTML under the cards), and steps, each [ lead, text HTML ]: the step's bold opening words with
 * their own punctuation, then the rest. An <ol> with the lead in <strong>, so its twin lines are the ones the plain list had.
 */
function ans_steps_html( array $o ) {
	$hid = ans_hid( $o );
	$h   = ans_open( 'steps', $hid, $o ) . '<div class="ph-ans-head">' . ans_heading( $hid, $o ) . ( empty( $o['intro'] ) ? '' : '<div class="ph-ans-body">' . $o['intro'] . '</div>' ) . '</div><ol class="ph-ans-grid ph-ans-g' . count( $o['steps'] ) . '" role="list">';
	foreach ( $o['steps'] as $st ) {
		$h .= '<li class="ph-ans-card"><strong class="ph-ans-card-h">' . ans_esc( $st[0] ) . '</strong> <span class="ph-ans-text">' . $st[1] . '</span></li>';
	}
	return $h . '</ol>' . ( empty( $o['after'] ) ? '' : '<div class="ph-ans-below">' . $o['after'] . '</div>' ) . '</div></section>';
}

/**
 * An icon list for a section's `below` (or an answer): short points as compact cards. $items: each [ lead, text HTML, icon ]: the point's bold
 * opening words with their own punctuation, then the rest. A <ul> with the lead in <strong>, so its twin lines are a plain list's.
 */
function ans_points_html( array $items ) {
	$h = '<ul class="ph-ans-grid ph-ans-points ph-ans-n' . count( $items ) . '" role="list">';
	foreach ( $items as $it ) {
		$h .= '<li class="ph-ans-card">' . ans_icon( $it[2] ?? '' ) . '<div><strong class="ph-ans-card-h">' . ans_esc( $it[0] ) . '</strong> <span class="ph-ans-text">' . $it[1] . '</span></div></li>';
	}
	return $h . '</ul>';
}

/**
 * Link tiles: a heading that is not a question, an intro line and cards that each lead to a page. $o: heading, eyebrow, id, hid, tone, width,
 * paper, intro (HTML), and items, each [ label, href, text, icon ]. The whole card is the link's target. The ": " between label and text is
 * kept for the twin and for screen readers only, so the twin line is "- [label](href): text", as in a plain list.
 */
function ans_links_html( array $o ) {
	$hid = ans_hid( $o );
	$h   = ans_open( 'links', $hid, $o ) . '<div class="ph-ans-head">' . ans_heading( $hid, $o ) . ( empty( $o['intro'] ) ? '' : '<div class="ph-ans-body">' . $o['intro'] . '</div>' ) . '</div><ul class="ph-ans-grid" role="list">';
	foreach ( $o['items'] as $it ) {
		$h .= '<li class="ph-ans-card">' . ans_icon( $it['icon'] ?? '' ) . '<a class="ph-ans-card-h ph-ans-link" href="' . ans_esc( $it['href'] ) . '">' . ans_esc( $it['label'] ) . '</a><span class="ph-ans-sr">: </span><span class="ph-ans-text">' . ans_esc( $it['text'] ) . '</span></li>';
	}
	return $h . '</ul></div></section>';
}

/**
 * A table for a section's `below`, with the look of the comparison table on /white-label-retail-media-platform/ (.ph-ind-compare-t); on a phone
 * each row is a card. $o: label (the table's accessible name), cols (plain text), rows (each: the row heading as plain text, then HTML
 * cells) and us (the number of the tinted column, 0 for none).
 */
function ans_table_html( array $o ) {
	$us = function ( $i ) use ( $o ) {
		return $i > 0 && (int) ( $o['us'] ?? 0 ) === $i ? ' class="ph-ans-us"' : '';
	};
	$h = '<div class="ph-ans-scroll" role="region" aria-label="' . ans_esc( $o['label'] ) . '" tabindex="0"><table class="ph-ans-table"><thead><tr>';
	foreach ( $o['cols'] as $i => $c ) {
		$h .= '<th scope="col"' . $us( $i ) . '>' . ans_esc( $c ) . '</th>';
	}
	$h .= '</tr></thead><tbody>';
	foreach ( $o['rows'] as $r ) {
		$h .= '<tr><th scope="row">' . ans_esc( $r[0] ) . '</th>';
		foreach ( array_slice( $r, 1 ) as $i => $c ) {
			$h .= '<td' . $us( $i + 1 ) . ' data-label="' . ans_esc( $o['cols'][ $i + 1 ] ) . '">' . $c . '</td>';
		}
		$h .= '</tr>';
	}
	return $h . '</tbody></table></div>';
}

/** True when a page's Elementor data (the _elementor_data meta string) holds one of the layouts: the page then needs enhance.css. */
function ans_in( $elementor_data ) {
	return is_string( $elementor_data ) && 1 === preg_match( '/\bph-ans-(?:band|wrap)\b/', $elementor_data );
}
