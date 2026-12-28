<?php
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) && ! defined( 'PH_LEGACY_COPY_TEST' ) ) {
	exit;
}

/*
 * Fifth one-time content migration (15 Dec 2026, ticket nFeLypYPSzSufeVsJzDQ, "Search & AI: one page each for omni-channel
 * personalisation and retail digital signage"). The pages it touches are Elementor V3 widgets, which the Elementor MCP can neither
 * read nor edit, so the copy changes are made here, inside each page's own _elementor_data (the content stays in Elementor; nothing
 * is printed around a heading or hero by code).
 *
 * - /personalisation/ (3566) becomes the omnichannel page: H1 "Omnichannel personalisation for retail, online and in-store." and
 *   one hero intro paragraph that opens with a two-sentence definition (and says "omni-channel" once). The H1 is set at 42px on
 *   desktop (was 80px: the 60-character H1 wrapped to five lines and pushed the buttons below the fold).
 * - /ai-agents/ (6254) drops "Omnichannel" from its eyebrow (its H1 never had it) and gets one hero intro paragraph.
 * - /digital-signage/ (7020) becomes the retail signage page: an H1 naming retail digital signage, one hero intro paragraph opening
 *   with a two-sentence definition of AI-native digital signage, a "Digital Signage by Industry" band (one line per industry page,
 *   inserted after the features band) and its "Professional Signage Made Simple" heading renamed.
 * - /amazon-signage/ (8877) keeps "Professional Signage Made Simple" as its one H1 (the only page that keeps the phrase); its second
 *   H1, "Getting Started", becomes an H2.
 * - Home (2389) stays the brand page: its "Professional Signage Made Simple" heading is renamed, its ">> Learn More" link to
 *   /digital-signage/ gets descriptive text and "omnichannel personalisation" links down to /personalisation/.
 *
 * Target kinds (each on one post, found by element id anywhere in the tree):
 *   replace  { post, element, setting, marker, find, replace }  the v2 matcher: `find` swapped for `replace` inside the value, only
 *            on exactly one match while the value contains `marker` (typography normalised); otherwise "skipped".
 *   set      { post, element, setting, marker, find: null, replace }  the whole value becomes `replace`, only while it contains `marker`.
 *   size     { post, element, setting, from, to }  a number at a dotted path (a font size) becomes `to`, only while it is `from`.
 *   insert   { post, after, element, marker, tree }  `tree` (one V3 element with its children) is inserted as the next sibling of
 *            element `after`, only while the element `after` contains `marker` in its JSON and no element with id `element` exists.
 * Runs once on init (priority 26, after v4) behind an atomic add_option lock. Options: ph_legacy_copy_v5 (result counts),
 * ph_legacy_copy_v5_lock, ph_legacy_copy_v5_rollback (before/after per target; an insert's before is "" and after is the tree JSON).
 * To undo: restore each target's "before" (or remove the inserted element) in Elementor, or rerun after deleting the first and third.
 */

const LEGACY_COPY_V5_DONE_OPTION     = 'ph_legacy_copy_v5';
const LEGACY_COPY_V5_LOCK_OPTION     = 'ph_legacy_copy_v5_lock';
const LEGACY_COPY_V5_ROLLBACK_OPTION = 'ph_legacy_copy_v5_rollback';
const LEGACY_COPY_V5_SITE            = 'https://personalisationhub.com';

/** The eight industry lines of the "Digital Signage by Industry" band: slug, link text, the rest of the line. */
function legacy_copy_v5_industries() {
	return array(
		array( 'grocery', 'Grocery and supermarket digital signage', 'offers in the aisle and at the deli counter, driven by your loyalty data.' ),
		array( 'convenience', 'Fuel and convenience digital signage', 'pump, forecourt and counter screens that turn a fuel stop into a basket.' ),
		array( 'pharmacy', 'Pharmacy digital signage', 'health and wellness campaigns at the counter and while customers wait.' ),
		array( 'telco', 'Telco retail digital signage', 'device and plan offers that match why each customer came in.' ),
		array( 'hospitality', 'Pub and hospitality digital signage', 'menus, specials and events on the screens in every venue.' ),
		array( 'fashion', 'Fashion and department store digital signage', 'collections and offers by store, season and shopper.' ),
		array( 'qsr', 'Quick service restaurant digital signage', 'menu boards and order-ready screens tied to the order queue.' ),
		array( 'banking', 'Bank branch digital signage', 'product messages in the branch, matched to the reason for the visit.' ),
	);
}

/** The band's text: a one-sentence intro, then one list item per industry page. */
function legacy_copy_v5_industry_html() {
	$h = '<p>The same platform runs the screens in every kind of store. Pick your industry to see how it works there.</p><ul>';
	foreach ( legacy_copy_v5_industries() as $row ) {
		// The kit styles every link pink and capitalised; these keep the brand teal and the line's own case (ph-designer: primary #169BC2).
		$h .= '<li><a href="' . LEGACY_COPY_V5_SITE . '/industries/' . $row[0] . '/" style="color: #169bc2; text-transform: none;">' . $row[1] . '</a>: ' . $row[2] . '</li>';
	}
	return $h . '</ul>';
}

/** The band as a V3 element tree: a boxed container (CSS ID ph-ds-industries) with an H2 heading and a text editor. */
function legacy_copy_v5_industry_tree() {
	return array(
		'id'       => 'b5d1a01',
		'elType'   => 'container',
		'isInner'  => false,
		'settings' => array(
			'content_width'  => 'boxed',
			'flex_direction' => 'column',
			'flex_gap'       => array( 'unit' => 'px', 'size' => 16, 'column' => '16', 'row' => '16', 'isLinked' => true ),
			'padding'        => array( 'unit' => 'px', 'top' => '64', 'right' => '24', 'bottom' => '64', 'left' => '24', 'isLinked' => false ),
			'padding_mobile' => array( 'unit' => 'px', 'top' => '40', 'right' => '16', 'bottom' => '40', 'left' => '16', 'isLinked' => false ),
			'_element_id'    => 'ph-ds-industries',
			'_title'         => 'Digital Signage by Industry',
		),
		'elements' => array(
			array(
				'id'         => 'b5d1a02',
				'elType'     => 'widget',
				'widgetType' => 'heading',
				'isInner'    => false,
				// The page's other section headings: 40px, weight 600, centred (measured on the live page, 15 Dec 2026).
				'settings'   => array(
					'title'                      => 'Digital Signage by Industry',
					'header_size'                => 'h2',
					'align'                      => 'center',
					'typography_typography'      => 'custom',
					'typography_font_size'       => array( 'unit' => 'px', 'size' => 40, 'sizes' => array() ),
					'typography_font_size_mobile' => array( 'unit' => 'px', 'size' => 28, 'sizes' => array() ),
					'typography_font_weight'     => '600',
				),
				'elements'   => array(),
			),
			array(
				'id'         => 'b5d1a03',
				'elType'     => 'widget',
				'widgetType' => 'text-editor',
				'isInner'    => false,
				'settings'   => array( 'editor' => legacy_copy_v5_industry_html() ),
				'elements'   => array(),
			),
		),
	);
}

/** The new hero intro paragraphs, word for word (pages/search-ai-pages.md holds the same text). */
function legacy_copy_v5_intros() {
	return array(
		3566 => 'Omnichannel personalisation (also written omni-channel) gives each customer one connected experience across your website, app and stores, using the same first-party data in every channel. Personalisation Hub is the omnichannel personalisation platform for retail that carries it into the store, onto screens, store sites and staff tablets, from one campaign running in your own cloud.',
		6254 => 'Personalisation Hub has been built for real-time personalisation since 2018, long before AI became a buzzword. Today your own AI agents and models write the brief, storyboard and creative for each campaign and launch it on web, mobile and in-store screens, inside your own cloud, so customer data never leaves it.',
		7020 => 'AI-native digital signage is screen software that chooses what each in-store screen plays from live store data and the shopper in front of it, instead of looping one fixed playlist. Personalisation Hub runs it for retail on the screens you already have, in your own AWS account, with AI agents that create the campaigns.',
	);
}

function legacy_copy_v5_targets() {
	$i = legacy_copy_v5_intros();
	return array(
		/* Home: the brand page links down with descriptive text, and drops the shared heading */
		array( 'post' => 2389, 'element' => '746b1cd', 'setting' => 'title',
			'marker' => 'Professional Signage Made Simple',
			'find' => 'Professional Signage Made Simple',
			'replace' => 'AI Digital Signage on Any Screen' ),
		array( 'post' => 2389, 'element' => '04f25c2', 'setting' => 'editor',
			'marker' => 'personalisationhub.com/digital-signage/',
			'find' => 'Learn More',
			'replace' => 'AI digital signage software for retail' ),
		array( 'post' => 2389, 'element' => '1971c5d', 'setting' => 'editor',
			'marker' => 'deliver omnichannel personalisation across every touchpoint.',
			'find' => 'deliver omnichannel personalisation across every touchpoint.',
			'replace' => 'deliver <a href="' . LEGACY_COPY_V5_SITE . '/personalisation/">omnichannel personalisation for retail</a> across every touchpoint.' ),
		/* /personalisation/: the omnichannel page */
		array( 'post' => 3566, 'element' => 'cbd2dbf', 'setting' => 'title',
			'marker' => 'Omnichannel Personalisation Bridging Online and In-Store',
			'find' => 'Omnichannel Personalisation Bridging Online and In-Store',
			'replace' => 'Omnichannel personalisation for retail, online and in-store.' ),
		/* The ticket's H1 is 60 characters: at the hero's 80px it wraps to five lines and pushes the buttons below the fold (hero-layout.mjs) */
		array( 'post' => 3566, 'element' => 'cbd2dbf', 'setting' => 'typography_font_size.size',
			'marker' => '80', 'from' => 80, 'to' => 42 ),
		array( 'post' => 3566, 'element' => '16ba2fa', 'setting' => 'editor',
			'marker' => 'extends digital personalisation into the physical world',
			'find' => null,
			'replace' => '<p>' . $i[3566] . '</p>' ),
		/* /ai-agents/: no longer competes for omnichannel */
		array( 'post' => 6254, 'element' => '00329e1', 'setting' => 'editor',
			'marker' => 'Omnichannel Personalisation | Built for AI',
			'find' => 'Omnichannel Personalisation | Built for AI',
			'replace' => 'AI Agents for Retail Personalisation' ),
		array( 'post' => 6254, 'element' => '16ba2fa', 'setting' => 'editor',
			'marker' => 'long before AI became a buzzword',
			'find' => null,
			'replace' => '<p>' . $i[6254] . '</p>' ),
		/* /digital-signage/: the retail signage page */
		array( 'post' => 7020, 'element' => 'cbd2dbf', 'setting' => 'title',
			'marker' => 'Your Screens Know Who Just Walked In',
			'find' => 'Your Screens Know Who Just Walked In. Most Digital Signage Doesn\'t',
			'replace' => 'Retail digital signage, made personal' ),
		array( 'post' => 7020, 'element' => '16ba2fa', 'setting' => 'editor',
			'marker' => 'plays the same content to everyone in the room',
			'find' => null,
			'replace' => '<p>' . $i[7020] . '</p>' ),
		/* The hero's Try Free with AWS button was hidden on tablets and phones, leaving no primary button there (hero-layout.mjs) */
		array( 'post' => 7020, 'element' => '8d1fdbe', 'setting' => 'hide_mobile',
			'marker' => 'hidden-mobile',
			'find' => null,
			'replace' => '' ),
		array( 'post' => 7020, 'element' => '8d1fdbe', 'setting' => 'hide_tablet',
			'marker' => 'hidden-tablet',
			'find' => null,
			'replace' => '' ),
		array( 'post' => 7020, 'element' => '688a154', 'setting' => 'title',
			'marker' => 'Professional Signage Made Simple',
			'find' => 'Professional Signage Made Simple',
			'replace' => 'Runs on the Screens You Already Have' ),
		array( 'post' => 7020, 'after' => '1fd8c23', 'element' => 'b5d1a01',
			'marker' => 'Digital Signage Features',
			'tree' => legacy_copy_v5_industry_tree() ),
		/* /amazon-signage/: the hardware page keeps the phrase as its one H1 */
		array( 'post' => 8877, 'element' => 'ac488c3', 'setting' => 'header_size',
			'marker' => 'h1',
			'find' => 'h1',
			'replace' => 'h2' ),
	);
}

/** True when an element with this id is anywhere in the tree. */
function legacy_copy_v5_has_id( array $elements, $id ) {
	foreach ( $elements as $el ) {
		if ( isset( $el['id'] ) && (string) $el['id'] === (string) $id ) {
			return true;
		}
		if ( ! empty( $el['elements'] ) && is_array( $el['elements'] ) && legacy_copy_v5_has_id( $el['elements'], $id ) ) {
			return true;
		}
	}
	return false;
}

/** Insert $t['tree'] after element $t['after']. Returns array( status, before, after ). */
function legacy_copy_v5_insert( array &$elements, array $t ) {
	foreach ( $elements as $k => $el ) {
		if ( isset( $el['id'] ) && (string) $el['id'] === $t['after'] ) {
			if ( false === strpos( (string) json_encode( $el, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ), $t['marker'] ) ) {
				return array( 'skipped', '', '' );
			}
			array_splice( $elements, $k + 1, 0, array( $t['tree'] ) );
			return array( 'changed', '', (string) json_encode( $t['tree'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) );
		}
		if ( ! empty( $el['elements'] ) && is_array( $el['elements'] ) ) {
			$r = legacy_copy_v5_insert( $elements[ $k ]['elements'], $t );
			if ( 'missing' !== $r[0] ) {
				return $r;
			}
		}
	}
	return array( 'missing', '', '' );
}

/** Set a whole setting value while it contains the marker. Returns array( status, before, after ). */
function legacy_copy_v5_set( array &$elements, array $t ) {
	foreach ( $elements as &$el ) {
		if ( isset( $el['id'] ) && (string) $el['id'] === $t['element'] ) {
			$ref = &legacy_copy_v2_ref( $el, $t['setting'] );
			$cur = null === $ref ? '' : $ref;
			if ( '' === $cur || ! legacy_copy_v2_has( $cur, $t['marker'] ) || $cur === $t['replace'] ) {
				return array( 'skipped', $cur, $cur );
			}
			$ref = $t['replace'];
			return array( 'changed', $cur, $t['replace'] );
		}
		if ( ! empty( $el['elements'] ) && is_array( $el['elements'] ) ) {
			$r = legacy_copy_v5_set( $el['elements'], $t );
			if ( 'missing' !== $r[0] ) {
				return $r;
			}
		}
	}
	return array( 'missing', '', '' );
}

/** Change a number at a dotted settings path from $t['from'] to $t['to']. Returns array( status, before, after ). */
function legacy_copy_v5_size( array &$elements, array $t ) {
	foreach ( $elements as &$el ) {
		if ( isset( $el['id'] ) && (string) $el['id'] === $t['element'] ) {
			$node = &$el['settings'];
			foreach ( explode( '.', $t['setting'] ) as $key ) {
				if ( ! is_array( $node ) || ! array_key_exists( $key, $node ) ) {
					return array( 'skipped', '', '' );
				}
				$node = &$node[ $key ];
			}
			if ( ! is_numeric( $node ) || (float) $node !== (float) $t['from'] ) {
				return array( 'skipped', (string) ( is_scalar( $node ) ? $node : '' ), (string) ( is_scalar( $node ) ? $node : '' ) );
			}
			$before = (string) $node;
			$node   = $t['to'];
			return array( 'changed', $before, (string) $t['to'] );
		}
		if ( ! empty( $el['elements'] ) && is_array( $el['elements'] ) ) {
			$r = legacy_copy_v5_size( $el['elements'], $t );
			if ( 'missing' !== $r[0] ) {
				return $r;
			}
		}
	}
	return array( 'missing', '', '' );
}

/** Pure core: apply every target for one post to its decoded _elementor_data. Returns array( data, results, changed ). */
function legacy_copy_v5_migrate_data( array $data, array $targets ) {
	$results = array();
	$changed = false;
	foreach ( $targets as $t ) {
		if ( isset( $t['tree'] ) ) {
			list( $status, $before, $after ) = legacy_copy_v5_has_id( $data, $t['element'] )
				? array( 'skipped', '', '' )
				: legacy_copy_v5_insert( $data, $t );
			$setting = 'insert-after:' . $t['after'];
		} elseif ( array_key_exists( 'to', $t ) ) {
			list( $status, $before, $after ) = legacy_copy_v5_size( $data, $t );
			$setting = $t['setting'];
		} elseif ( null === $t['find'] ) {
			list( $status, $before, $after ) = legacy_copy_v5_set( $data, $t );
			$setting = $t['setting'];
		} else {
			list( $status, $before, $after ) = legacy_copy_v2_apply_target( $data, $t );
			$setting = $t['setting'];
		}
		$results[] = array( 'post' => $t['post'], 'element' => $t['element'], 'setting' => $setting, 'status' => $status, 'before' => $before, 'after' => $after );
		if ( 'changed' === $status ) {
			$changed = true;
		}
	}
	return array( $data, $results, $changed );
}

function legacy_copy_v5_run() {
	if ( get_option( LEGACY_COPY_V5_DONE_OPTION ) ) {
		return;
	}
	// add_option fails when the row exists: atomic, so two requests cannot both run the migration.
	if ( ! add_option( LEGACY_COPY_V5_LOCK_OPTION, (string) time(), '', 'no' ) ) {
		return;
	}
	$all     = array();
	$by_post = array();
	foreach ( legacy_copy_v5_targets() as $t ) {
		$by_post[ $t['post'] ][] = $t;
	}
	foreach ( $by_post as $post_id => $targets ) {
		$raw  = get_post_meta( $post_id, '_elementor_data', true );
		$data = is_string( $raw ) ? json_decode( $raw, true ) : $raw;
		if ( ! is_array( $data ) ) {
			foreach ( $targets as $t ) {
				$all[] = array( 'post' => $post_id, 'element' => $t['element'], 'setting' => $t['setting'] ?? 'insert-after:' . $t['after'], 'status' => 'missing', 'before' => '', 'after' => '' );
			}
			continue;
		}
		list( $data, $results, $changed ) = legacy_copy_v5_migrate_data( $data, $targets );
		if ( $changed ) {
			update_post_meta( $post_id, '_elementor_data', wp_slash( wp_json_encode( $data ) ) );
			legacy_copy_v2_clear_caches( $post_id );
		}
		$all = array_merge( $all, $results );
	}
	update_option( LEGACY_COPY_V5_ROLLBACK_OPTION, $all, false );
	update_option(
		LEGACY_COPY_V5_DONE_OPTION,
		array(
			'ran_at'  => gmdate( 'c' ),
			'changed' => count( array_filter( $all, function ( $r ) { return 'changed' === $r['status']; } ) ),
			'skipped' => count( array_filter( $all, function ( $r ) { return 'skipped' === $r['status']; } ) ),
			'missing' => count( array_filter( $all, function ( $r ) { return 'missing' === $r['status']; } ) ),
		),
		false
	);
	delete_option( LEGACY_COPY_V5_LOCK_OPTION );
}

if ( function_exists( 'add_action' ) && ! defined( 'PH_LEGACY_COPY_TEST' ) ) {
	add_action( 'init', __NAMESPACE__ . '\\legacy_copy_v5_run', 26 );
}
