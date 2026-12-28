<?php
/**
 * Simple business models (Dec 2026) for the industry pages whose calculator had no download: Fuel & Convenience, Retail Media,
 * Grocery, Fashion, Quick Service Restaurants and Banking. One spec per industry page key, one set of formulas, one workbook
 * builder. The on-page calculators are unchanged (enhance.js: MODELS.conv and MODELS.rm); this file mirrors them, and
 * tests/simple-model.test.* keep the two equal.
 *
 * - simple_specs()  : per industry: type ('conv' | 'rm'), names and the inputs in page order (same ids and defaults as CALC in enhance.js).
 *                     Optional 'joint' (Retail Media, 15 Dec 2026): a labelled line on the bigger joint opportunity, added to the workbook's
 *                     Notes and to the calculator's outcome text (calculators.php); it changes no figure.
 * - simple_calc()   : the formula. 'total' is the incremental revenue a year, the figure the page shows; 'total3' is three years of it.
 * - simple_xlsx()   : the downloadable workbook, pre-filled with the visitor's values, every step a live formula.
 * - REST            : see simple-lead.php.
 *
 * conv: customers a year = sites × customers per day × 365. Personalised offers lift today's conversion by the uplift percentage
 *       (and, where the page has it, targeted campaigns add extra visits). Extra purchases × value = incremental revenue.
 * rm  : retail media revenue (sites × screens × revenue per screen per month × 12 × screen time sold × (1 + targeting premium))
 *       plus the conv sum for personalised offers.
 * The model is deliberately simple: each of the three years repeats the annual figure (no ramp, growth or churn).
 */
namespace AngieSnippets\PhIndustryEnhancements_10063;

if ( ! defined( 'ABSPATH' ) && ! defined( 'PH_TELCO_MODEL_TEST' ) ) {
	exit;
}

require_once __DIR__ . '/telco-model.php';
require_once __DIR__ . '/pharmacy-model.php';

const SIMPLE_DAYS  = 365; // trading days per year (CALC.per in enhance.js).
const SIMPLE_YEARS = 3;

/** One input: id, label, default, min, max, step, kind ('n' count, '$' dollars, '%' percent), unit text, assumption (a slider on the page). */
function simple_field( $id, $label, $def, $min, $max, $step, $kind, $unit, $assumption = false ) {
	return array( 'id' => $id, 'label' => $label, 'def' => $def, 'min' => $min, 'max' => $max, 'step' => $step, 'kind' => $kind, 'unit' => $unit, 'assumption' => $assumption );
}

function simple_specs() {
	$upl = function ( $label = 'Uplift in conversion from personalised offers' ) {
		return simple_field( 'upl', $label, 15, 0, 50, 1, '%', '% of today\'s rate', true );
	};
	$rm  = function ( $stores, $screens, $traffic ) use ( $upl ) {
		return array(
			simple_field( 'stores', 'Stores', $stores, 0, 20000, 1, 'n', 'stores' ),
			simple_field( 'screens', 'Screens per store', $screens, 0, 500, 1, 'n', 'screens / store' ),
			simple_field( 'rev', 'Media revenue per screen per month', 300, 0, 100000, 1, '$', '$ / screen / month' ),
			simple_field( 'traffic', 'Shoppers per store per day', $traffic, 0, 100000, 50, 'n', 'shoppers / store / day' ),
			simple_field( 'conv', 'In-store conversion percentage today', 10, 0, 100, 0.5, '%', '% of shoppers' ),
			simple_field( 'value', 'Average offer spend', 12, 0, 1000000, 0.5, '$', '$ / offer purchase' ),
			simple_field( 'sell', 'Screen time sold', 50, 10, 100, 5, '%', '% of screen time', true ),
			simple_field( 'prem', 'Premium for loyalty-targeted campaigns', 30, 0, 100, 5, '%', '% on media revenue', true ),
			$upl(),
		);
	};
	return array(
		'convenience'  => array(
			'type' => 'conv', 'name' => 'Fuel & Convenience', 'file' => 'Fuel-Convenience', 'site' => 'store', 'visits' => 'Fuel customers', 'buy' => 'in-store purchases', 'audience' => 'Fuel and convenience retailers',
			'fields' => array(
				simple_field( 'stores', 'Stores', 500, 0, 20000, 1, 'n', 'stores' ),
				simple_field( 'traffic', 'Fuel customers per store per day', 600, 0, 100000, 10, 'n', 'customers / store / day' ),
				simple_field( 'conv', 'Fuel customers who walk in and buy today', 25, 0, 100, 0.5, '%', '% of fuel customers' ),
				simple_field( 'value', 'Average in-store spend', 9, 0, 1000000, 0.5, '$', '$ / purchase' ),
				$upl(),
			),
		),
		'retail-media' => array(
			'type' => 'rm', 'name' => 'Retail Media', 'file' => 'Retail-Media', 'site' => 'store', 'visits' => 'Shoppers', 'buy' => 'offer purchases', 'audience' => 'Retailers launching an in-store retail media network',
			/* 15 Dec 2026 (KmslnZNbO5nA4kXK3Ftp): media revenue stays the headline; this labelled line names the bigger joint opportunity (no new figure). */
			'joint' => 'Media revenue is the headline of this case. Beyond it, the incremental sales from personalised offers are the bigger joint opportunity, shared between you and the brands that fund the offers.',
			'fields' => $rm( 400, 8, 2000 ),
		),
		'grocery'      => array(
			'type' => 'rm', 'name' => 'Grocery & Supermarkets', 'file' => 'Grocery', 'site' => 'store', 'visits' => 'Shoppers', 'buy' => 'offer purchases', 'audience' => 'Grocery and supermarket retailers',
			'fields' => $rm( 150, 6, 1700 ),
		),
		'fashion'      => array(
			'type' => 'conv', 'name' => 'Fashion & Department Stores', 'file' => 'Fashion', 'site' => 'store', 'visits' => 'Visitors', 'buy' => 'transactions', 'audience' => 'Fashion retailers and department stores',
			'fields' => array(
				simple_field( 'stores', 'Stores', 80, 0, 20000, 1, 'n', 'stores' ),
				simple_field( 'traffic', 'Visitors per store per day', 550, 0, 100000, 10, 'n', 'visitors / store / day' ),
				simple_field( 'conv', 'Visitors who buy today', 20, 0, 100, 0.5, '%', '% of visitors' ),
				simple_field( 'value', 'Average transaction value', 90, 0, 1000000, 1, '$', '$ / transaction' ),
				$upl(),
			),
		),
		'qsr'          => array(
			'type' => 'conv', 'name' => 'Quick Service Restaurants', 'file' => 'Quick-Service-Restaurants', 'site' => 'restaurant', 'visits' => 'Orders', 'buy' => 'upsells', 'audience' => 'Quick service restaurant operators',
			'fields' => array(
				simple_field( 'stores', 'Restaurants', 200, 0, 20000, 1, 'n', 'restaurants' ),
				simple_field( 'traffic', 'Orders per restaurant per day', 850, 0, 100000, 10, 'n', 'orders / restaurant / day' ),
				simple_field( 'conv', 'Orders that take an upsell today', 20, 0, 100, 0.5, '%', '% of orders' ),
				simple_field( 'value', 'Average upsell value', 4, 0, 1000000, 0.5, '$', '$ / upsell' ),
				$upl( 'Uplift in upsell rate from personalised offers' ),
			),
		),
		'banking'      => array(
			'type' => 'conv', 'name' => 'Banking', 'file' => 'Banking', 'site' => 'branch', 'visits' => 'Visits', 'buy' => 'home loans', 'audience' => 'Retail banks with branch networks',
			'fields' => array(
				simple_field( 'stores', 'Branches', 100, 0, 20000, 1, 'n', 'branches' ),
				simple_field( 'traffic', 'Visits per branch per day', 60, 0, 100000, 5, 'n', 'visits / branch / day' ),
				simple_field( 'conv', 'Visits that become a new home loan today', 0.5, 0, 100, 0.1, '%', '% of visits' ),
				simple_field( 'value', 'Lifetime revenue per home loan', 15000, 0, 1000000, 500, '$', '$ / home loan' ),
				simple_field( 'walk', 'Extra branch visits from targeted campaigns', 5, 0, 20, 1, '%', '% more visits', true ),
				$upl(),
			),
		),
	);
}

/** The spec for an industry page key, or null. */
function simple_spec( $key ) {
	$all = simple_specs();
	return is_string( $key ) && isset( $all[ $key ] ) ? $all[ $key ] : null;
}

/** Clamp a submitted value set to the spec; missing or bad values fall back to the default. */
function simple_clean( $key, $in ) {
	$out = array();
	foreach ( simple_spec( $key )['fields'] as $f ) {
		$v               = is_array( $in ) && isset( $in[ $f['id'] ] ) && is_numeric( $in[ $f['id'] ] ) ? (float) $in[ $f['id'] ] : (float) $f['def'];
		$out[ $f['id'] ] = max( $f['min'], min( $f['max'], $v ) );
	}
	return $out;
}

/** Mirrors core() and MODELS.conv / MODELS.rm in enhance.js. Percentages are whole numbers (15 = 15%). */
function simple_calc( $key, $v ) {
	$rm       = 'rm' === simple_spec( $key )['type'];
	$base     = $v['stores'] * $v['traffic'] * SIMPLE_DAYS;
	$extra    = $base * ( isset( $v['walk'] ) ? $v['walk'] : 0 ) / 100;
	$newConv  = $v['conv'] * ( 1 + $v['upl'] / 100 );
	$today    = $base * $v['conv'] / 100;
	$fromWalk = $extra * $v['conv'] / 100;
	$fromConv = ( $base + $extra ) * ( $newConv - $v['conv'] ) / 100;
	$n        = $fromWalk + $fromConv;
	$offers   = $n * $v['value'];
	$media    = $rm ? $v['stores'] * $v['screens'] * $v['rev'] * 12 * $v['sell'] / 100 * ( 1 + $v['prem'] / 100 ) : 0.0;
	$annual   = $media + $offers;
	$years    = array();
	for ( $y = 1; $y <= SIMPLE_YEARS; $y++ ) {
		$years[] = array( 'total' => $annual, 'cum' => $annual * $y );
	}
	return array(
		'base' => $base, 'extra' => $extra, 'newConv' => $newConv, 'today' => $today, 'fromWalk' => $fromWalk, 'fromConv' => $fromConv,
		'n' => $n, 'offers' => $offers, 'media' => $media, 'total' => $annual, 'total3' => $annual * SIMPLE_YEARS, 'years' => $years, 'runRate' => $annual / 12,
	);
}

function simple_filename( $key ) {
	return 'Personalisation-Hub-' . simple_spec( $key )['file'] . '-Business-Model.xlsx';
}

/** Build the workbook bytes for an industry and a cleaned value set. Returns '' if ZipArchive is missing. */
function simple_xlsx( $key, $v ) {
	if ( ! class_exists( '\ZipArchive' ) ) {
		return '';
	}
	$sp   = simple_spec( $key );
	$rm   = 'rm' === $sp['type'];
	$c    = simple_calc( $key, $v );
	$walk = isset( $v['walk'] );
	$kind = array( 'n' => 2, '$' => 9, '%' => 8 ); // yellow input styles.

	/* Assumptions: yellow cells are the visitor's values; everything else follows from them. */
	$a    = array();
	$ref  = array(); // field id => cell on Assumptions.
	$a[1] = array( telco_cell( 'A1', $sp['name'] . ' business model: edit yellow cells only', null, 7 ) );
	$a[3] = array( telco_cell( 'A3', 'Your figures', null, 1 ) );
	$r    = 4;
	foreach ( array( false, true ) as $pass ) {
		if ( $pass ) {
			$r++;
			$a[ $r ] = array( telco_cell( 'A' . $r, 'Assumptions (starting points: change them to match your business)', null, 1 ) );
			$r++;
		}
		foreach ( $sp['fields'] as $f ) {
			if ( $f['assumption'] !== $pass ) {
				continue;
			}
			$val             = '%' === $f['kind'] ? $v[ $f['id'] ] / 100 : (float) $v[ $f['id'] ];
			$a[ $r ]         = array( telco_cell( 'B' . $r, $f['label'] ), telco_cell( 'C' . $r, $val, null, $kind[ $f['kind'] ] ), telco_cell( 'D' . $r, $f['unit'] ) );
			$ref[ $f['id'] ] = 'C' . $r;
			$r++;
		}
	}
	$r++;
	$a[ $r ] = array( telco_cell( 'A' . $r, 'Calendar', null, 1 ) );
	$r++;
	$a[ $r ]     = array( telco_cell( 'B' . $r, 'Trading days per year' ), telco_cell( 'C' . $r, (float) SIMPLE_DAYS, null, 2 ), telco_cell( 'D' . $r, 'days / year' ) );
	$ref['days'] = 'C' . $r;
	$r++;
	$a[ $r ]      = array( telco_cell( 'B' . $r, 'Years modelled' ), telco_cell( 'C' . $r, (float) SIMPLE_YEARS, null, 0 ), telco_cell( 'D' . $r, 'years' ) );
	$ref['years'] = 'C' . $r;
	$r           += 2;
	$a[ $r ]      = array( telco_cell( 'A' . $r, 'Notes', null, 1 ) );
	$notes        = array(
		'All figures are in USD. They are estimates based on the values entered on personalisationhub.com, not a guarantee. Yellow cells are inputs; everything else is calculated.',
		'A simple model: each of the three years repeats the annual figure. No ramp-up, growth or churn is assumed.',
		'Targeting uses your own customer and loyalty data, or aggregate data only. Customer data stays in your own environment.',
	);
	if ( ! empty( $sp['joint'] ) ) {
		$notes[] = $sp['joint'];
	}
	foreach ( $notes as $n ) {
		$r++;
		$a[ $r ] = array( telco_cell( 'A' . $r, $n ) );
	}
	$A = function ( $id ) use ( $ref ) {
		return 'Assumptions!$C$' . substr( $ref[ $id ], 1 );
	};

	/* Annual model: one row per step, column C a live formula. */
	$m    = array();
	$at   = array(); // step => cell on the Annual Model sheet.
	$m[1] = array( telco_cell( 'A1', 'Annual model: incremental revenue a year, step by step', null, 7 ) );
	$m[3] = array( telco_cell( 'A3', 'Step', null, 1 ), telco_cell( 'B3', 'Unit', null, 1 ), telco_cell( 'C3', 'A year', null, 1 ) );
	$r    = 4;
	$head = function ( $t ) use ( &$m, &$r ) {
		$r++;
		$m[ $r ] = array( telco_cell( 'A' . $r, $t, null, 1 ) );
		$r++;
	};
	$row = function ( $id, $label, $unit, $val, $f, $s ) use ( &$m, &$r, &$at ) {
		$m[ $r ]   = array( telco_cell( 'A' . $r, $label ), telco_cell( 'B' . $r, $unit ), telco_cell( 'C' . $r, (float) $val, $f, $s ) );
		$at[ $id ] = 'C' . $r;
		$r++;
	};
	$site  = $sp['site'];
	$sites = 'branch' === $site ? 'branches' : $site . 's';
	$buy  = $sp['buy'];
	if ( $rm ) {
		$head( 'RETAIL MEDIA REVENUE' );
		$row( 'screens', 'Screens, all ' . $sites, 'screens', $v['stores'] * $v['screens'], $A( 'stores' ) . '*' . $A( 'screens' ), 4 );
		$row( 'full', 'Media revenue a year with all screen time sold', '$', $v['stores'] * $v['screens'] * $v['rev'] * 12, $at['screens'] . '*' . $A( 'rev' ) . '*12', 3 );
		$row( 'sell', 'Screen time sold', '%', $v['sell'] / 100, $A( 'sell' ), 5 );
		$row( 'prem', 'Premium for loyalty-targeted campaigns', '%', $v['prem'] / 100, $A( 'prem' ), 5 );
		$row( 'media', 'Retail media revenue a year, loyalty-targeted', '$', $c['media'], $at['full'] . '*' . $at['sell'] . '*(1+' . $at['prem'] . ')', 6 );
	}
	$head( $rm ? 'SALES FROM PERSONALISED OFFERS' : 'INCREMENTAL REVENUE FROM PERSONALISED OFFERS' );
	$row( 'base', $sp['visits'] . ' a year, all ' . $sites, strtolower( $sp['visits'] ), $c['base'], $A( 'stores' ) . '*' . $A( 'traffic' ) . '*' . $A( 'days' ), 4 );
	if ( $walk ) {
		$row( 'extra', 'Extra ' . strtolower( $sp['visits'] ) . ' a year from targeted campaigns', strtolower( $sp['visits'] ), $c['extra'], $at['base'] . '*' . $A( 'walk' ), 4 );
	}
	$row( 'conv', 'Conversion today', '%', $v['conv'] / 100, $A( 'conv' ), 5 );
	$row( 'newConv', 'Conversion with personalised offers', '%', $c['newConv'] / 100, $at['conv'] . '*(1+' . $A( 'upl' ) . ')', 5 );
	$row( 'today', ucfirst( $buy ) . ' a year, today', $buy, $c['today'], $at['base'] . '*' . $at['conv'], 4 );
	if ( $walk ) {
		$row( 'fromWalk', 'Extra ' . $buy . ' a year from the extra ' . strtolower( $sp['visits'] ), $buy, $c['fromWalk'], $at['extra'] . '*' . $at['conv'], 4 );
	}
	$all = $walk ? '(' . $at['base'] . '+' . $at['extra'] . ')' : $at['base'];
	$row( 'fromConv', 'Extra ' . $buy . ' a year from higher conversion', $buy, $c['fromConv'], $all . '*(' . $at['newConv'] . '-' . $at['conv'] . ')', 4 );
	$row( 'n', 'Extra ' . $buy . ' a year', $buy, $c['n'], ( $walk ? $at['fromWalk'] . '+' : '' ) . $at['fromConv'], 4 );
	$valueLabel = '';
	foreach ( $sp['fields'] as $f ) {
		if ( 'value' === $f['id'] ) {
			$valueLabel = $f['label'];
		}
	}
	$row( 'value', $valueLabel, '$', $v['value'], $A( 'value' ), 3 );
	$row( 'offers', $rm ? 'Incremental sales from personalised offers a year' : 'Incremental revenue a year', '$', $c['offers'], $at['n'] . '*' . $at['value'], 6 );
	if ( $rm ) {
		$head( 'TOTAL' );
		$row( 'annual', 'Incremental revenue a year', '$', $c['total'], $at['media'] . '+' . $at['offers'], 6 );
	} else {
		$at['annual'] = $at['offers'];
	}
	$M = "'Annual Model'!";
	$R = function ( $id ) use ( $at, $M ) {
		return $M . '$C$' . substr( $at[ $id ], 1 );
	};

	/* Summary. */
	$s    = array();
	$s[1] = array( telco_cell( 'A1', '3-year summary', null, 7 ) );
	$s[3] = array( telco_cell( 'A3', 'Incremental revenue (USD)', null, 1 ) );
	$s[4] = array( telco_cell( 'A4', 'Year', null, 1 ), telco_cell( 'B4', 'Incremental revenue ($)', null, 1 ), telco_cell( 'C4', 'Cumulative revenue ($)', null, 1 ) );
	for ( $y = 0; $y < SIMPLE_YEARS; $y++ ) {
		$r       = 5 + $y;
		$s[ $r ] = array( telco_cell( 'A' . $r, 'Year ' . ( $y + 1 ) ), telco_cell( 'B' . $r, $c['years'][ $y ]['total'], $R( 'annual' ), 3 ), telco_cell( 'C' . $r, $c['years'][ $y ]['cum'], 0 === $y ? 'B5' : 'C' . ( $r - 1 ) . '+B' . $r, 3 ) );
	}
	$s[8]  = array( telco_cell( 'A8', '3-year total', null, 1 ), telco_cell( 'B8', $c['total3'], 'SUM(B5:B7)', 6 ), telco_cell( 'C8', $c['total3'], 'C7', 6 ) );
	$s[10] = array( telco_cell( 'A10', 'Key metrics', null, 1 ) );
	$s[11] = array( telco_cell( 'A11', 'Incremental revenue a year (the figure on the page)' ), telco_cell( 'B11', $c['total'], $R( 'annual' ), 3 ) );
	$s[12] = array( telco_cell( 'A12', 'Monthly revenue run-rate' ), telco_cell( 'B12', $c['runRate'], 'B11/12', 3 ) );
	$s[13] = array( telco_cell( 'A13', 'Incremental revenue per ' . $site . ' per year' ), telco_cell( 'B13', $v['stores'] > 0 ? $c['total'] / $v['stores'] : 0.0, 'IF(' . $A( 'stores' ) . '=0,0,B11/' . $A( 'stores' ) . ')', 3 ) );
	$s[14] = array( telco_cell( 'A14', 'Extra ' . $buy . ' a year' ), telco_cell( 'B14', $c['n'], $R( 'n' ), 4 ) );
	$r     = 15;
	if ( $rm ) {
		$s[15] = array( telco_cell( 'A15', 'Retail media revenue, 3 years' ), telco_cell( 'B15', $c['media'] * SIMPLE_YEARS, $R( 'media' ) . '*' . $A( 'years' ), 3 ) );
		$s[16] = array( telco_cell( 'A16', 'Sales from personalised offers, 3 years' ), telco_cell( 'B16', $c['offers'] * SIMPLE_YEARS, $R( 'offers' ) . '*' . $A( 'years' ), 3 ) );
		$r     = 17;
	}
	$s[ $r + 1 ] = array( telco_cell( 'A' . ( $r + 1 ), 'Each year repeats the annual figure. Estimates based on the values entered on personalisationhub.com, in USD. Not a guarantee.' ) );

	/* Sensitivity: 3-year total at three uplifts against three values, every cell a live formula. */
	$sn    = array();
	$sn[1] = array( telco_cell( 'A1', 'Sensitivity: 3-year incremental revenue (USD)', null, 7 ) );
	$sn[3] = array( telco_cell( 'A3', $valueLabel . ' against your figure (down) and the uplift from personalised offers (across). Other inputs as on the Assumptions sheet.' ) );
	$ups   = array( 0.10, 0.15, 0.20 );
	$mult  = array( 0.8, 1.0, 1.2 );
	$sn[4] = array( telco_cell( 'A4', 'Value / uplift', null, 1 ) );
	foreach ( $ups as $k => $u ) {
		$sn[4][] = telco_cell( telco_col( 2 + $k ) . '4', $u, null, 5 );
	}
	$convNow = $v['conv'] / 100;
	foreach ( $mult as $j => $mu ) {
		$r        = 5 + $j;
		$sn[ $r ] = array( telco_cell( 'A' . $r, $mu, null, 5 ) );
		foreach ( $ups as $k => $u ) {
			$L          = telco_col( 2 + $k );
			$val        = ( $c['media'] + $v['value'] * $mu * $convNow * ( $c['extra'] + ( $c['base'] + $c['extra'] ) * $u ) ) * SIMPLE_YEARS;
			$f          = '(' . ( $rm ? $R( 'media' ) . '+' : '' ) . $R( 'value' ) . '*$A' . $r . '*' . $R( 'conv' ) . '*(' . ( $walk ? $R( 'extra' ) . '+(' . $R( 'base' ) . '+' . $R( 'extra' ) . ')' : $R( 'base' ) ) . '*' . $L . '$4))*' . $A( 'years' );
			$sn[ $r ][] = telco_cell( $L . $r, $val, $f, 3 );
		}
	}
	$sn[9] = array( telco_cell( 'A9', 'Estimates, not a guarantee.' ) );

	$wide = '<cols><col min="1" max="1" width="58" customWidth="1"/><col min="2" max="2" width="46" customWidth="1"/><col min="3" max="6" width="22" customWidth="1"/></cols>';
	$dn   = '';
	foreach ( $ref as $id => $cell ) {
		$dn .= '<definedName name="In_' . $id . '">Assumptions!$C$' . substr( $cell, 1 ) . '</definedName>';
	}
	$dn       .= '<definedName name="AnnualIncrementalRevenue">' . $R( 'annual' ) . '</definedName>';
	$sheetsXml = '';
	$overrides = '';
	$rels      = '';
	foreach ( array( 'Assumptions', 'Annual Model', '3-Year Summary', 'Sensitivity' ) as $k => $nm ) {
		$n          = $k + 1;
		$sheetsXml .= '<sheet name="' . $nm . '" sheetId="' . $n . '" r:id="rId' . $n . '"/>';
		$overrides .= '<Override PartName="/xl/worksheets/sheet' . $n . '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>';
		$rels      .= '<Relationship Id="rId' . $n . '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' . $n . '.xml"/>';
	}
	$files = array(
		'[Content_Types].xml'        => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' . $overrides . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
		'_rels/.rels'                => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
		'xl/workbook.xml'            => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' . $sheetsXml . '</sheets><definedNames>' . $dn . '</definedNames><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>',
		'xl/_rels/workbook.xml.rels' => '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' . $rels . '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>',
		'xl/styles.xml'              => pharm_styles(),
		'xl/worksheets/sheet1.xml'   => telco_sheet( $a, $wide ),
		'xl/worksheets/sheet2.xml'   => telco_sheet( $m, $wide ),
		'xl/worksheets/sheet3.xml'   => telco_sheet( $s, $wide ),
		'xl/worksheets/sheet4.xml'   => telco_sheet( $sn, $wide ),
	);
	$tmp = function_exists( 'wp_tempnam' ) ? wp_tempnam( 'simple-model' ) : tempnam( sys_get_temp_dir(), 'simple' );
	$zip = new \ZipArchive();
	if ( true !== $zip->open( $tmp, \ZipArchive::OVERWRITE ) ) {
		return '';
	}
	foreach ( $files as $name => $body ) {
		$zip->addFromString( $name, $body );
	}
	$zip->close();
	$bytes = (string) file_get_contents( $tmp );
	@unlink( $tmp ); // phpcs:ignore WordPress.PHP.NoSilencedErrors,WordPress.WP.AlternativeFunctions
	return $bytes;
}
