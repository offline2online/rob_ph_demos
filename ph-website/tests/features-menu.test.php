<?php
/** php ph-website/tests/features-menu.test.php : the one-time reorder of the header's Features menu (panel 3213, menus 11 and 5). No WordPress. */
define( 'PH_LEGACY_COPY_TEST', 1 );
$GLOBALS['opts'] = array(); $GLOBALS['meta'] = array(); $GLOBALS['items'] = array(); $GLOBALS['writes'] = 0; $GLOBALS['stuck'] = 0; $GLOBALS['cleared'] = array();
function get_option( $k, $d = false ) { return array_key_exists( $k, $GLOBALS['opts'] ) ? $GLOBALS['opts'][ $k ] : $d; }
function add_option( $k, $v ) { if ( array_key_exists( $k, $GLOBALS['opts'] ) ) { return false; } $GLOBALS['opts'][ $k ] = $v; return true; }
function update_option( $k, $v ) { $GLOBALS['opts'][ $k ] = $v; return true; }
function delete_option( $k ) { unset( $GLOBALS['opts'][ $k ] ); return true; }
function get_post_meta( $id, $k ) { return $GLOBALS['meta'][ $id ][ $k ] ?? ''; }
function update_post_meta( $id, $k, $v ) { $GLOBALS['writes']++; $GLOBALS['meta'][ $id ][ $k ] = stripslashes( $v ); return true; }
function delete_post_meta( $id, $k ) { $GLOBALS['cleared'][] = "$id:$k"; return true; }
function wp_slash( $s ) { return addslashes( $s ); }
function wp_json_encode( $d ) { return json_encode( $d ); }
function wp_get_nav_menu_items( $menu ) { return array_map( function ( $r ) { return (object) $r; }, array_values( $GLOBALS['items'][ $menu ] ?? array() ) ); }
function wp_update_post( $p ) {
	$GLOBALS['writes']++;
	if ( $p['ID'] === $GLOBALS['stuck'] ) { return 0; }
	foreach ( $GLOBALS['items'] as $m => $rows ) { if ( isset( $rows[ $p['ID'] ] ) ) { $GLOBALS['items'][ $m ][ $p['ID'] ]['menu_order'] = $p['menu_order']; } }
	return $p['ID'];
}
require dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/legacy-copy-v2.php';
require dirname( __DIR__ ) . '/snippets/ph-industry-enhancements/features-menu.php';
use function AngieSnippets\PhIndustryEnhancements_10063\{features_menu_run,features_menu_order,features_menu_read};
$f = 0; $n = 0;
function ok( $c, $m ) { global $f, $n; $n++; if ( ! $c ) { $f++; fwrite( STDERR, "FAIL: $m\n" ); } }

/* The three places as they were read on the live site on 29 Dec 2026. */
const PANEL_BEFORE   = array( '89427ca', '399c967', '28b5a1b', '12e6d91', '85e7a4e', 'aa0cb1d', '1d5ccb7', '05708ba' );
const DESKTOP_BEFORE = array( 7275 => 7020, 3242 => 2711, 3241 => 3035, 3274 => 3266, 6306 => 6254, 3505 => 3477, 3595 => 3566, 3997 => 3973 );
const MOBILE_BEFORE  = array( 3727 => 3566, 7276 => 7020, 3995 => 3973, 2757 => 2711, 3065 => 3035, 3728 => 3477, 6307 => 6254, 3729 => 3266 );
function tile( $id ) { return array( 'id' => $id, 'elType' => 'widget', 'widgetType' => 'elementskit-image-box', 'settings' => array( 'ekit_image_box_title_text' => "Tile \"$id\" \\ é", 'n' => array( 1, 2 ) ), 'elements' => array() ); }
function menu_rows( $parent, $kids, $after ) {
	$rows = array( $parent => array( 'ID' => $parent, 'object_id' => $parent, 'menu_item_parent' => '0', 'menu_order' => 1, 'title' => 'Features' ) );
	$at   = 2;
	foreach ( $kids as $id => $page ) { $rows[ $id ] = array( 'ID' => $id, 'object_id' => (string) $page, 'menu_item_parent' => (string) $parent, 'menu_order' => $at++, 'title' => "t$id" ); }
	foreach ( $after as $id ) { $rows[ $id ] = array( 'ID' => $id, 'object_id' => $id, 'menu_item_parent' => '0', 'menu_order' => $at++, 'title' => "t$id" ); }
	return $rows;
}
function seed() {
	$GLOBALS['opts'] = array(); $GLOBALS['writes'] = 0; $GLOBALS['stuck'] = 0; $GLOBALS['cleared'] = array();
	$GLOBALS['meta']  = array( 3213 => array( '_elementor_data' => json_encode( array( array( 'id' => 'fcf5fdd', 'elType' => 'container', 'settings' => array( 'container_type' => 'grid' ), 'elements' => array_map( 'tile', PANEL_BEFORE ) ) ) ) ) );
	$GLOBALS['items'] = array( 11 => menu_rows( 3208, DESKTOP_BEFORE, array( 4815, 9468, 5450 ) ), 5 => menu_rows( 3726, MOBILE_BEFORE, array( 4799, 5451, 2807 ) ) );
}
function panel() { return json_decode( $GLOBALS['meta'][3213]['_elementor_data'], true )[0]; }
function pages( $menu, $parent ) { $r = array_filter( $GLOBALS['items'][ $menu ], function ( $i ) use ( $parent ) { return (int) $i['menu_item_parent'] === $parent; } ); usort( $r, function ( $a, $b ) { return $a['menu_order'] <=> $b['menu_order']; } ); return array_map( 'intval', array_column( $r, 'object_id' ) ); }
function untouched( $m ) { return array_map( function ( $i ) { unset( $i['menu_order'] ); return $i; }, $m ); }
function snap() { return json_encode( array( $GLOBALS['meta'], $GLOBALS['items'] ) ); }
function state() { return get_option( 'ph_features_menu_v1' )['state'] ?? null; }

$paths = array_column( features_menu_order(), 'path' );
ok( array( '/personalisation/', '/digital-signage/', '/white-label-retail-media-platform/', '/retail-queue-management/', '/retail-appointment-bookings/', '/localisation-geo-targeting/', '/store-sites/', '/ai-agents/' ) === $paths, "the ticket's order" );
$want = array_column( features_menu_order(), 'page' );

seed();
$items = $GLOBALS['items']; $first = snap();
features_menu_run();
ok( 'applied' === state(), 'applied: ' . json_encode( get_option( 'ph_features_menu_v1' ) ) );
ok( array_column( features_menu_order(), 'tile' ) === array_column( panel()['elements'], 'id' ), 'panel in the new order' );
ok( array_map( 'tile', array_column( features_menu_order(), 'tile' ) ) === panel()['elements'] && array( 'container_type' => 'grid' ) === panel()['settings'], 'every tile and the grid keep their settings' );
ok( $want === pages( 11, 3208 ) && $want === pages( 5, 3726 ), 'both menus in the new order' );
ok( untouched( $items[11] ) === untouched( $GLOBALS['items'][11] ) && untouched( $items[5] ) === untouched( $GLOBALS['items'][5] ), 'titles, links and parents unchanged' );
foreach ( array( 11 => array( 3208, 4815, 9468, 5450 ), 5 => array( 3726, 4799, 5451, 2807 ) ) as $m => $ids ) { foreach ( $ids as $id ) { ok( $items[ $m ][ $id ] === $GLOBALS['items'][ $m ][ $id ], "menu $m item $id keeps its place" ); } }
foreach ( array( 3213, 2330, 2903 ) as $id ) { ok( in_array( "$id:_elementor_element_cache", $GLOBALS['cleared'], true ), "document $id cache cleared" ); }
ok( false === get_option( 'ph_features_menu_v1_lock' ), 'lock released' );

/* already done: nothing written, and an order someone sets later is kept */
$w = $GLOBALS['writes']; $s = snap();
features_menu_run();
ok( $w === $GLOBALS['writes'] && $s === snap(), 'a second run writes nothing' );

/* undo */
features_menu_run( 'restore' );
ok( 'restored' === state() && $first === snap(), 'restore puts all three orders back' );
$w = $GLOBALS['writes'];
features_menu_run( 'restore' ); features_menu_run();
ok( $w === $GLOBALS['writes'], 'restore runs once, and apply does not follow it' );

/* refused: any place that does not hold the eight leaves all three as they are */
$bad = array(
	'a ninth panel tile'       => function () { $d = json_decode( $GLOBALS['meta'][3213]['_elementor_data'], true ); $d[0]['elements'][] = tile( 'new0001' ); $GLOBALS['meta'][3213]['_elementor_data'] = json_encode( $d ); },
	'no panel data'            => function () { $GLOBALS['meta'] = array(); },
	'a desktop item missing'   => function () { unset( $GLOBALS['items'][11][3595] ); },
	'a mobile item relinked'   => function () { $GLOBALS['items'][5][3729]['object_id'] = '9971'; },
	'a ninth mobile item'      => function () { $GLOBALS['items'][5][99] = array( 'ID' => 99, 'object_id' => 1, 'menu_item_parent' => '3726', 'menu_order' => 99, 'title' => 'x' ); },
	'a menu that is not there' => function () { unset( $GLOBALS['items'][5] ); },
);
foreach ( $bad as $name => $break ) {
	seed(); $break(); $s = snap();
	features_menu_run();
	ok( 'refused' === state() && $s === snap() && 0 === $GLOBALS['writes'] && 1 <= count( get_option( 'ph_features_menu_v1' )['why'] ), "$name: refused, nothing written" );
}

/* a write that does not take: all three go back */
seed(); $GLOBALS['stuck'] = 3729; $s = snap();
features_menu_run();
ok( 'failed' === state() && $s === snap(), 'a failed write puts everything back' );

/* another request holds the lock */
seed(); add_option( 'ph_features_menu_v1_lock', '1' );
features_menu_run();
ok( 0 === $GLOBALS['writes'] && null === state(), 'a held lock blocks the run' );

echo $f ? "features-menu: $f failed\n" : "features-menu: $n checks passed\n";
exit( $f ? 1 : 0 );
