<?php
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) && ! defined( 'PH_LEGACY_COPY_TEST' ) ) {
	exit;
}

/*
 * One-time migration (29 Dec 2026, ticket cMypD18FkGaFv2rhqgQB): the order of the eight features in the header's Features menu.
 * The order is stored in three places, and all three get the same one:
 *   - the desktop panel: Elementor document 3213 (elementskit_content), the tiles of grid container fcf5fdd. They are V3 widgets, which
 *     the Elementor MCP refuses to move (elementor_v3_not_supported), hence a migration, as legacy-copy.php and legacy-logos.php;
 *   - the plain list of the same menu: WordPress menu "Mega Menu - desktop" (11), the children of item 3208;
 *   - the phone menu: WordPress menu "Header Menu - Mobile" (5), the children of item 3726, shown by popup 2903.
 * Order only: tiles and items keep their settings, titles and links. "Connected Retail Experiences" is stored in none of them:
 * connected.php adds it after the last child when a menu is printed, so it stays last. The footer has its own list and is not touched.
 *
 * All or nothing: every place must hold exactly the eight known features, else nothing is written and the result says why. After it has
 * run once, a change made in WordPress or Elementor is kept: this never runs again.
 * Options: ph_features_menu_v1 (result), ph_features_menu_v1_lock, ph_features_menu_v1_rollback (the three orders before).
 * To undo: publish this file with FEATURES_MENU_MODE 'restore'. It puts the saved orders back, once.
 */

const FEATURES_MENU_MODE            = 'apply';
const FEATURES_MENU_DONE_OPTION     = 'ph_features_menu_v1';
const FEATURES_MENU_LOCK_OPTION     = 'ph_features_menu_v1_lock';
const FEATURES_MENU_ROLLBACK_OPTION = 'ph_features_menu_v1_rollback';
const FEATURES_MENU_PANEL_POST      = 3213;
const FEATURES_MENU_PANEL_GRID      = 'fcf5fdd';
/** Documents that print the menu, so their cached markup goes too: the panel, the header and the phone menu's popup. */
const FEATURES_MENU_DOCUMENTS = array( 3213, 2330, 2903 );

/** The order, once. page: the page id every menu item links to; tile: the panel's Elementor widget; desktop and mobile: menu item ids. */
function features_menu_order() {
	return array(
		array( 'path' => '/personalisation/', 'page' => 3566, 'tile' => '89427ca', 'desktop' => 3595, 'mobile' => 3727 ),
		array( 'path' => '/digital-signage/', 'page' => 7020, 'tile' => '399c967', 'desktop' => 7275, 'mobile' => 7276 ),
		array( 'path' => '/white-label-retail-media-platform/', 'page' => 3266, 'tile' => '05708ba', 'desktop' => 3274, 'mobile' => 3729 ),
		array( 'path' => '/retail-queue-management/', 'page' => 2711, 'tile' => '28b5a1b', 'desktop' => 3242, 'mobile' => 2757 ),
		array( 'path' => '/retail-appointment-bookings/', 'page' => 3035, 'tile' => 'aa0cb1d', 'desktop' => 3241, 'mobile' => 3065 ),
		array( 'path' => '/localisation-geo-targeting/', 'page' => 3973, 'tile' => '12e6d91', 'desktop' => 3997, 'mobile' => 3995 ),
		array( 'path' => '/store-sites/', 'page' => 3477, 'tile' => '1d5ccb7', 'desktop' => 3505, 'mobile' => 3728 ),
		array( 'path' => '/ai-agents/', 'page' => 6254, 'tile' => '85e7a4e', 'desktop' => 6306, 'mobile' => 6307 ),
	);
}

/** The two WordPress menus: menu id and the "Features" item the eight sit under. */
function features_menu_menus() {
	return array(
		'desktop' => array( 'menu' => 11, 'parent' => 3208 ),
		'mobile'  => array( 'menu' => 5, 'parent' => 3726 ),
	);
}

/** True when both lists hold the same ids, each once, in any order. */
function features_menu_same_set( array $a, array $b ) {
	sort( $a );
	sort( $b );
	return $a === $b;
}

/**
 * Pure core for the panel: the decoded _elementor_data with the grid's tiles in the order of $ids. Returns array( data, before, reason );
 * reason is '' when the grid was found and holds exactly those tiles, else the data comes back as it was.
 */
function features_menu_panel( array $data, array $ids ) {
	foreach ( $data as $i => $el ) {
		if ( ! is_array( $el ) || FEATURES_MENU_PANEL_GRID !== (string) ( $el['id'] ?? '' ) ) {
			continue;
		}
		$by_id = array();
		$tiles = is_array( $el['elements'] ?? null ) ? $el['elements'] : array();
		foreach ( $tiles as $tile ) {
			$by_id[ (string) ( $tile['id'] ?? '' ) ] = $tile;
		}
		$before = array_map( 'strval', array_keys( $by_id ) );
		if ( count( $tiles ) !== count( $by_id ) || ! features_menu_same_set( $before, $ids ) ) {
			return array( $data, $before, 'the panel does not hold exactly the eight known tiles' );
		}
		$data[ $i ]['elements'] = array_map( function ( $id ) use ( $by_id ) { return $by_id[ $id ]; }, $ids );
		return array( $data, $before, '' );
	}
	return array( $data, array(), 'the panel grid is not in the document' );
}

/** The stored children of one menu's Features item: array( rows of id, page and position in menu order, reason ). */
function features_menu_children( $which ) {
	$menu = features_menu_menus()[ $which ];
	$rows = array();
	// output OBJECT: the default renumbers menu_order 1..n in what it returns, which would hide the stored positions a rollback needs.
	foreach ( (array) wp_get_nav_menu_items( $menu['menu'], array( 'post_status' => 'publish', 'output' => OBJECT ) ) as $it ) {
		if ( is_object( $it ) && (int) $it->menu_item_parent === $menu['parent'] ) {
			$rows[] = array( 'id' => (int) $it->ID, 'page' => (int) $it->object_id, 'position' => (int) $it->menu_order );
		}
	}
	usort( $rows, function ( $a, $b ) { return $a['position'] <=> $b['position']; } );
	$want = array_column( features_menu_order(), 'page', $which );
	$have = array_column( $rows, 'page', 'id' );
	ksort( $want );
	ksort( $have );
	$slots = array_column( $rows, 'position' );
	if ( $want !== $have || count( $slots ) !== count( array_unique( $slots ) ) ) {
		return array( $rows, "the $which menu does not hold exactly the eight known features" );
	}
	return array( $rows, '' );
}

/** The positions the menu's eight already use, handed out in the order of $ids: item id => position. */
function features_menu_positions( array $now, array $ids ) {
	$slots = array_values( $now );
	sort( $slots );
	return array_combine( $ids, $slots );
}

/** What is stored now: array( data, orders by place, reasons ). The panel is a list of tile ids; a menu is item id => position, in order. */
function features_menu_read() {
	$raw    = get_post_meta( FEATURES_MENU_PANEL_POST, '_elementor_data', true );
	$data   = is_string( $raw ) ? json_decode( $raw, true ) : $raw;
	$data   = is_array( $data ) ? $data : array();
	$orders = array();
	$why    = array();
	list( , $orders['panel'], $reason ) = features_menu_panel( $data, array_column( features_menu_order(), 'tile' ) );
	if ( '' !== $reason ) {
		$why[] = $reason;
	}
	foreach ( array_keys( features_menu_menus() ) as $which ) {
		list( $rows, $reason ) = features_menu_children( $which );
		$orders[ $which ]      = array_column( $rows, 'position', 'id' );
		if ( '' !== $reason ) {
			$why[] = $reason;
		}
	}
	return array( $data, $orders, $why );
}

/** Write the three orders. The caller has checked that every place holds the eight. Returns true when all three read back as asked. */
function features_menu_save( array $target ) {
	list( $data, $orders ) = features_menu_read();
	if ( $orders['panel'] !== $target['panel'] ) {
		list( $data ) = features_menu_panel( $data, $target['panel'] );
		update_post_meta( FEATURES_MENU_PANEL_POST, '_elementor_data', wp_slash( wp_json_encode( $data ) ) );
	}
	foreach ( array_keys( features_menu_menus() ) as $which ) {
		foreach ( $target[ $which ] as $id => $position ) {
			if ( $position !== ( $orders[ $which ][ $id ] ?? null ) ) {
				wp_update_post( array( 'ID' => $id, 'menu_order' => $position ) );
			}
		}
	}
	foreach ( FEATURES_MENU_DOCUMENTS as $post_id ) {
		legacy_copy_v2_clear_caches( $post_id );
	}
	list( , $after ) = features_menu_read();
	return $after === $target;
}

function features_menu_run( $mode = FEATURES_MENU_MODE ) {
	$done  = get_option( FEATURES_MENU_DONE_OPTION );
	$state = is_array( $done ) ? (string) ( $done['state'] ?? '' ) : '';
	if ( 'restore' === $mode ? 'applied' !== $state : '' !== $state ) {
		return;
	}
	// add_option fails when the row exists: atomic, so two requests cannot both run the migration.
	if ( ! add_option( FEATURES_MENU_LOCK_OPTION, (string) time(), '', 'no' ) ) {
		return;
	}
	list( , $before, $why ) = features_menu_read();
	$target = get_option( FEATURES_MENU_ROLLBACK_OPTION );
	if ( 'restore' !== $mode && ! $why ) {
		$target = array( 'panel' => array_column( features_menu_order(), 'tile' ) );
		foreach ( array_keys( features_menu_menus() ) as $which ) {
			$target[ $which ] = features_menu_positions( $before[ $which ], array_column( features_menu_order(), $which ) );
		}
	}
	if ( $why || ! is_array( $target ) ) {
		$state = 'refused';
	} elseif ( 'restore' === $mode ) {
		$state = features_menu_save( $target ) ? 'restored' : 'failed';
	} else {
		update_option( FEATURES_MENU_ROLLBACK_OPTION, $before, false );
		$state = 'applied';
		if ( ! features_menu_save( $target ) ) {
			features_menu_save( $before ); // never leave the three places in different orders.
			$state = 'failed';
		}
	}
	update_option( FEATURES_MENU_DONE_OPTION, array( 'ran_at' => gmdate( 'c' ), 'state' => $state, 'why' => $why ), false );
	delete_option( FEATURES_MENU_LOCK_OPTION );
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_LEGACY_COPY_TEST' ) ) {
	add_action( 'init', __NAMESPACE__ . '\\features_menu_run', 27, 0 );
}
