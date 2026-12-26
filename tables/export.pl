#!/usr/bin/perl
# Exports ExifTool's tag tables, lookup hashes and conversion code as JSON, for pack.ts.
# Runs only when updating ExifTool: perl tables/export.pl <exiftool-dir> > tables.json
use strict;
use warnings;
no warnings qw(once recursion redefine);
use B ();
use B::Deparse;

my $dir;
BEGIN { $dir = shift @ARGV or die "usage: export.pl <exiftool-dir>\n"; unshift @INC, "$dir/lib" }
use Image::ExifTool;

# Formats and features that showexif never shows: video, audio, documents, Canon's editing recipes,
# and the camera debug dump that some Qualcomm phones add.
my $SKIP_MODULE = qr/^(Audible|ID3|GM|Kandao|Parrot|MIE|CanonVRD|Qualcomm|Protobuf|WTV|ASF|Real|M2TS|MPEG|H264|
  Flash|PDF|PostScript|ZIP|OOXML|EXE|LNK|MXF|DICOM|Garmin|Matroska|Torrent|HTML|VCard|RTF|TNEF|Palm|InDesign|LigoGPS)$/x;
my $KEEP_QUICKTIME = qr/^(Main|FileType|Meta|ItemInfo|ItemProp|ItemPropCont|ColorRep|HEVCConfig|AV1Config|ContentLightLevel|
  Handler|ItemRef|GroupsList|DataInfo|DataRef|Movie|MovieHeader|Track|TrackHeader|Media|MediaHeader|MediaInfo|SampleTable|
  MetaSampleDesc|OtherSampleDesc|VisualSampleDesc|VideoHeader|AudioHeader|CleanAperture|PixelAspectRatio|MasteringDisplay.*|
  StereoImage|AudioSampleDesc|AuxiliaryC.*|Stream|TrackAperture|TrackRef|EditList|CreateDate|BitrateInfo|Profile|FileProf|VideoProf)$/x;
# Those of FlashPix are for documents, and for how an .fpx file stores its picture. The segments of a JPEG never use them.
my %SKIP_TABLE = map { ("Image::ExifTool::$_" => 1) } qw(Microsoft::Xtra Canon::uuid2 Photoshop::EPS RIFF::Info RIFF::Exif
  RIFF::Hdrl RIFF::JUNK RIFF::OpenDML RIFF::Tdat RIFF::StreamHeader RIFF::BroadcastExt
  FlashPix::WordDocument FlashPix::DocumentInfo FlashPix::CompObj
  FlashPix::Image FlashPix::ImageInfo FlashPix::SubimageHdr FlashPix::DataObject FlashPix::Transform FlashPix::Operation FlashPix::GlobalInfo);

# Tables that the Rust code opens by name, beyond those reachable through SubDirectory.
my @ROOTS = map { "Image::ExifTool::$_" } qw(Extra Composite Exif::Main GPS::Main XMP::Main XMP::other XMP::SVG XMP::otherSVG
  XMP::SEAL XMP::XML IPTC::Main Photoshop::Main Photoshop::Header Photoshop::ImageData Photoshop::Layers Photoshop::Annotations Photoshop::Unknown ICC_Profile::Main ICC_Profile::Header
  ICC_Profile::ViewingConditions ICC_Profile::Measurement ICC_Profile::Metadata
  PNG::Main PNG::TextualData PNG::ImageHeader GIF::Main GIF::Screen GIF::Animation GIF::Extensions JFIF::Main JFIF::Extension
  JPEG::Main JPEG::SOF JPEG::Adobe JPEG::AdobeCM JPEG::GraphConv JPEG::AVI1 JPEG::Ocad JPEG::JPS JPEG::EPPIM JPEG::NITF JPEG::SPIFF
  JPEG::MediaJukebox JPEG::HDR HP::TDHD GoPro::GPMF DJI::Info DJI::ThermalParams DJI::ThermalParams2 DJI::ThermalParams3
  InfiRay::Version InfiRay::Factory InfiRay::Picture InfiRay::MixMode InfiRay::OpMode InfiRay::Isothermal InfiRay::Sensor
  Samsung::APP5 Samsung::Trailer Scalado::Main Stim::Main Ricoh::RMETA Casio::QVCI FLIR::FFF Pentax::Main Unknown::Main Kodak::Meta
  FlashPix::Main APP12::Ducky APP12::PictureInfo MPF::Main Trailer::Vivo Trailer::OnePlus Trailer::Google QuickTime::Main Jpeg2000::Main
  Jpeg2000::ImageHeader Jpeg2000::ColorSpec CBOR::Main JSON::Main JXL::Main PLIST::Main PanasonicRaw::Main CanonRaw::Main MinoltaRaw::Main SigmaRaw::Main
  SigmaRaw::Header SigmaRaw::HeaderExt SigmaRaw::Properties FujiFilm::RAF FujiFilm::RAFHeader FujiFilm::IFD FujiFilm::RAFData FujiFilm::MRAW
  KyoceraRaw::Main PhaseOne::Main DNG::OriginalRaw GeoTiff::Main PrintIM::Main RIFF::Main BMP::Main BMP::OS2 ICO::Main
  QuickTime::Stream PhotoMechanic::Main FotoStation::Main Nikon::Scan Leaf::Unknown Sony::PIC Sony::SRF2 Sony::SR2SubIFD Apple::RunTime Apple::Main);

my $deparse = B::Deparse->new('-p', '-q', '-sC');
my (%tables, %shared, %ids, %code, @codeQueue, %globals, %skipped);
my $next = 0;

sub name_of { my $gv = B::svref_2object($_[0])->GV; $gv->STASH->NAME . '::' . $gv->NAME }

sub json_str {
  my $s = shift;
  utf8::encode($s) if utf8::is_utf8($s);
  $s =~ s/([\x00-\x1f"\\\x7f-\xff])/sprintf('\\u%04x', ord $1)/ge;
  return qq("$s");
}

# Every value becomes a JSON string or number, or an object that names its kind.
sub value {
  my $v = shift;
  return 'null' unless defined $v;
  if (!ref $v) {
    my $flags = B::svref_2object(\$v)->FLAGS;
    return $v + 0 if $flags & B::SVf_IOK and !($flags & B::SVf_POK);
    return sprintf '{"n":"%.17g"}', $v if $flags & B::SVf_NOK and !($flags & B::SVf_POK);
    return json_str($v);
  }
  return '{"c":' . code($v) . '}' if ref $v eq 'CODE';
  return '{"s":' . value($$v) . '}' if ref $v eq 'SCALAR' or ref $v eq 'REF';
  return 'null' unless ref $v eq 'HASH' or ref $v eq 'ARRAY';
  unless ($ids{$v}) {
    $ids{$v} = ++$next;
    $shared{$next} = undef;
    my $id = $next;
    $shared{$id} = ref $v eq 'ARRAY'
      ? '[' . join(',', map { value($_) } @$v) . ']'
      : '{"h":[' . join(',', map { '[' . json_str($_) . ',' . value($$v{$_}) . ']' } grep { !/^(Notes|OTHERInv)$/ } sort keys %$v) . ']}';
  }
  return qq({"r":$ids{$v}});
}

# Registers a named or anonymous sub and returns its id.
sub code {
  my $ref = shift;
  return $ids{$ref} if $ids{$ref};
  $ids{$ref} = ++$next;
  push @codeQueue, [$next, $ref, name_of($ref)];
  return $next;
}

# Code strings are evaluated inside these packages, with these variables in scope.
my %snippets;
sub snippet {
  my ($text, $pkg) = @_;
  my $key = "$pkg\0$text";
  return $snippets{$key} if $snippets{$key};
  my $sub = eval "package Image::ExifTool$pkg; no strict; no warnings; sub { my (\$self,\$val,\@val,\%val); $text\n}";
  unless ($sub) { # ExifTool itself fails to evaluate these, and warns of it
    (my $e = $@) =~ s/ at .*//s;
    warn("fails: $text ($e)\n");
    return snippet('die ' . B::perlstring("$e\n"), $pkg);
  }
  my $id = $snippets{$key} = ++$next;
  push @codeQueue, [$id, $sub, "snippet"];
  return $id;
}

my %DROP = map { $_ => 1 } qw(Notes PrintConvColumns ValueConvInv PrintConvInv RawConvInv Shift Hidden Protected WriteGroup WriteCondition
  WriteHook WriteOnly DelCheck WriteCheck Permanent SeparateTable Table TagID Index GotGroups Flags Mandatory DataMember PrintInt DelGroup
  Flattened PropertyPath RootTagInfo ParentTagInfo Module PrintSort SeparateTable WriteAlso IsComposite NewTagID WriteLast ForceWrite MinVal MaxVal);
my %SNIPPET = map { $_ => 1 } qw(Condition RawConv ValueConv PrintConv Hook ChangeBase WrongBase IsOffset);
my %SUBDIR_SNIPPET = map { $_ => 1 } qw(Start Base OffsetPt Validate FixOffsets);

sub conv {
  my $c = shift;
  return '{"e":' . snippet($c, '') . '}' if !ref $c;
  return '{"l":[' . join(',', map { defined $_ ? conv($_) : 'null' } @$c) . ']}' if ref $c eq 'ARRAY';
  return value($c);
}

my @queue;
sub taginfo {
  my ($info, $table) = @_;
  my @out;
  for my $key (sort keys %$info) {
    next if $DROP{$key} or $key =~ /^_/;
    my $v = $$info{$key};
    next unless defined $v or $key =~ /Conv$/;
    if ($key eq 'SubDirectory') {
      ref $v eq 'HASH' or next;
      my @sub;
      for my $k (sort keys %$v) {
        # DirStart only counts in a FlashPix file, not in the segments of a JPEG.
        next if $k =~ /^(WriteProc|DirDataPos|DirStart|.*Inv)$/;
        my $x = $$v{$k};
        if ($k eq 'TagTable') {
          my $t = open_table($x);
          push @sub, '"TagTable":' . json_str($t || '');
        } elsif ($k eq 'ProcessProc') { push @sub, '"ProcessProc":' . json_str(ref $x ? name_of($x) : $x) if $x }
        elsif ($SUBDIR_SNIPPET{$k} and !ref $x and ($k ne "Start" or $x !~ /^-?(0x[\da-f]+|\d+)$/i)) { push @sub, qq("$k":{"e":) . snippet($x, '::Exif') . '}' }
        else { push @sub, json_str($k) . ':' . value($x) }
      }
      push @out, '"SubDirectory":{' . join(',', @sub) . '}';
    } elsif ($SNIPPET{$key}) {
      push @out, qq("$key":) . (defined $v ? conv($v) : 'null');
    } elsif ($key eq 'Struct') {
      push @out, '"Struct":' . struct($v) if ref $v;
    } elsif ($key =~ /^(Format|Count)$/ and $v =~ /\[.*[\$a-z].*\]/i) {
      my ($f, $e) = $v =~ /(.*)\[(.*)\]/s;
      push @out, qq("$key":) . json_str($f) . ',"FormatCount":{"e":' . snippet($e, '') . '}';
    } else {
      push @out, json_str($key) . ':' . value($v);
    }
  }
  return '{' . join(',', @out) . '}';
}

my %structs;
sub struct {
  my $s = shift;
  my $id = $ids{$s};
  unless ($id) {
    $id = $ids{$s} = ++$next;
    my @f;
    for my $k (sort keys %$s) {
      my $v = $$s{$k};
      if ($k =~ /^(STRUCT_NAME|NAMESPACE|TYPE|GROUPS)$/) {
        $v = Image::ExifTool::XMP::RegisterNamespace($s) if $k eq 'NAMESPACE' and defined $v;
        push @f, json_str($k) . ':' . value($v) unless $k eq 'GROUPS';
      }
      elsif (ref $v eq 'HASH') { push @f, json_str($k) . ':' . taginfo($v) }
    }
    $structs{$id} = '{' . join(',', @f) . '}';
  }
  return $id;
}

sub open_table {
  my $name = shift;
  return undef unless $name;
  $name = "Image::ExifTool::$name" unless $name =~ /^Image::ExifTool::/;
  my ($m, $t) = $name =~ /^Image::ExifTool::(\w+?)(?:::(.*))?$/ or return undef;
  if ($m =~ $SKIP_MODULE or $SKIP_TABLE{$name} or ($m eq 'QuickTime' and $t !~ $KEEP_QUICKTIME)) { $skipped{$name}++; return undef }
  push @queue, $name unless exists $tables{$name};
  $tables{$name} //= undef;
  return $name;
}

# Load everything that contributes Composite tags before reading that table.
for (qw(Exif GPS XMP IPTC Photoshop ICC_Profile PNG GIF JPEG QuickTime Jpeg2000 JXL Canon Nikon Sony Pentax Olympus Minolta Panasonic FujiFilm
  Kodak Casio Samsung Sigma SigmaRaw CanonRaw MinoltaRaw PanasonicRaw KyoceraRaw PhaseOne DNG Ricoh Reconyx FLIR DJI Google Apple Leaf RIFF Stim MPF APP12 InfiRay
  FlashPix)) {
  eval "require Image::ExifTool::$_" or die $@;
}
require 'Image/ExifTool/XMP2.pl';
require 'Image/ExifTool/XMPStruct.pl';
require 'Image/ExifTool/WriteIPTC.pl';
require Image::ExifTool::PDF; # for a date in XMP

# This one finds the names of lenses through the name of a variable, which can't be translated. Here they are in a hash.
eval <<'END' or die $@;
  package Image::ExifTool::XMP;
  no warnings;
  %Image::ExifTool::XMP::lensTypes = (
    Canon => \%Image::ExifTool::Canon::canonLensTypes, Nikon => \%Image::ExifTool::Nikon::nikonLensIDs,
    Pentax => \%Image::ExifTool::Pentax::pentaxLensTypes, Sony => \%Image::ExifTool::Sony::sonyLensTypes,
    Sigma => \%Image::ExifTool::SigmaRaw::sigmaLensTypes, Samsung => \%Image::ExifTool::Samsung::samsungLensTypes,
    Leica => \%Image::ExifTool::Panasonic::leicaLensTypes,
  );
  sub PrintLensID {
    local $_;
    my ($et, $id, $make, $info, $focalLength, $lensModel, $maxAv) = @_;
    my %alt = (Pentax => 'Ricoh');
    foreach my $mk (qw(Canon Nikon Pentax Sony Sigma Samsung Leica)) {
      next unless $make =~ /$mk/i or ($alt{$mk} and $make =~ /$alt{$mk}/i);
      my $printConv = $Image::ExifTool::XMP::lensTypes{$mk};
      %$printConv or last;
      my ($sf, $lf, $sa, $la);
      if ($info) {
        my @a = split ' ', $info;
        $_ eq 'undef' and $_ = undef foreach @a;
        ($sf, $lf, $sa, $la) = @a;
        if ($mk eq 'Sony' and
          (($focalLength and (($sf and $focalLength < $sf - 0.5) or ($lf and $focalLength > $lf + 0.5))) or
           ($maxAv and (($sa and $maxAv < $sa - 0.15) or ($la and $maxAv > $la + 0.15))))) {
          undef $sf; undef $lf; undef $sa; undef $la;
        } elsif ($maxAv) {
          undef $sa;
        }
      }
      if ($mk eq 'Pentax' and $id =~ /^\d+$/) {
        $id = join(' ', unpack('C*', pack('n', $id)));
      }
      if ($mk eq 'Nikon') {
        $id = sprintf('%X', $id);
        $id = "0$id" if length($id) & 0x01;
        $id =~ s/(..)/$1 /g and $id =~ s/ $//;
        my (%newConv, %used);
        my $i = 0;
        foreach (grep /^$id/, keys %$printConv) {
          my $lens = $$printConv{$_};
          next if $used{$lens};
          $used{$lens} = 1;
          $newConv{$i ? "$id.$i" : $id} = $lens;
          ++$i;
        }
        $printConv = \%newConv;
      }
      my $str = $$printConv{$id} || "Unknown ($id)";
      return Image::ExifTool::Exif::PrintLensID($et, $str, $printConv, undef, $id, $focalLength, $sa, $maxAv, $sf, $lf, $lensModel);
    }
    return "Unknown ($id)";
  }
  1;
END

# Opening a structure registers its namespace, so keep the names that ExifTool starts with.
my %nsURI = %Image::ExifTool::XMP::nsURI;

# Remember which module each Composite tag came from: ExifTool only builds those of loaded modules.
my @out;
open_table($_) for @ROOTS;
while (defined(my $name = shift @queue)) {
  my $table = Image::ExifTool::GetTagTable($name) or (warn("no table $name\n"), next);
  my @attr;
  for my $k (sort grep { /^[A-Z][A-Z_\d]+$/ and $Image::ExifTool::specialTags{$_} } keys %$table) {
    next if $k =~ /^(NOTES|WRITE_\w+|CHECK_PROC|INIT_TABLE|TABLE_NAME|SHORT_NAME|LANG_INFO|DATAMEMBER|IS_OFFSET|IS_SUBDIR|WRITABLE|EXTRACT_UNKNOWN|SRC_TABLE|PREFERRED)$/;
    my $v = $$table{$k};
    if ($k eq 'PROCESS_PROC') { push @attr, '"PROCESS_PROC":' . json_str(ref $v ? name_of($v) : $v) if $v }
    elsif ($k eq 'PRINT_CONV') { push @attr, '"PRINT_CONV":' . (defined $v ? conv($v) : 'null') }
    elsif ($k eq 'NAMESPACE') { push @attr, '"NAMESPACE":' . value($v) }
    elsif ($k eq 'VARS' ) { push @attr, '"VARS":{' . join(',', map { json_str($_) . ':' . value($$v{$_}) } sort keys %$v) . '}' }
    else { push @attr, json_str($k) . ':' . value($v) }
  }
  my @tags;
  for my $id (sort(Image::ExifTool::TagTableKeys($table))) {
    my $entry = $$table{$id};
    next if $name =~ /::Stream$/ and $id !~ /^(JPEG|CTMD|SampleTime|SampleDuration)$/; # what CR3 files use
    my @infos = Image::ExifTool::GetTagInfoList($table, $id);
    next unless @infos;
    push @tags, '[' . json_str($id) . ',' . (ref $entry eq 'ARRAY' ? 'true' : 'false') . ',[' . join(',', map { taginfo($_, $name) } @infos) . ']]';
  }
  $tables{$name} = '{"attrs":{' . join(',', @attr) . '},"tags":[' . join(",\n", @tags) . ']}';
}

# Lookups that the Rust code uses directly.
my @GLOBALS = qw(%Image::ExifTool::fileTypeLookup %Image::ExifTool::mimeType %Image::ExifTool::moduleName %Image::ExifTool::magicNumber
  @Image::ExifTool::fileTypes %Image::ExifTool::fileTypeExt %Image::ExifTool::weakMagic
  %Image::ExifTool::XMP::stdXlatNS %Image::ExifTool::XMP::xmpNS
  %Image::ExifTool::Canon::canonLensTypes %Image::ExifTool::Nikon::nikonLensIDs %Image::ExifTool::Pentax::pentaxLensTypes
  %Image::ExifTool::Sony::sonyLensTypes %Image::ExifTool::Sony::sonyLensTypes2 %Image::ExifTool::SigmaRaw::sigmaLensTypes %Image::ExifTool::Sigma::sigmaLensTypes
  %Image::ExifTool::Samsung::samsungLensTypes %Image::ExifTool::Panasonic::leicaLensTypes %Image::ExifTool::Minolta::minoltaLensTypes
  %Image::ExifTool::PhotoMechanic::colorClasses);
sub global {
  my $token = shift;
  return if exists $globals{$token};
  my ($sigil, $name) = $token =~ /^([\$\@%])(.*)/;
  no strict 'refs';
  my $ref = $sigil eq '%' ? (%$name ? \%$name : undef) : $sigil eq '@' ? (@$name ? \@$name : undef) : (defined $$name && !ref \$$name eq 'GLOB' ? \$$name : defined $$name ? \$$name : undef);
  $globals{$token} = $ref ? ($sigil eq '$' ? value($$ref) : value($ref)) : undef;
}
# File-scoped lookups of ExifTool.pm have no package name. Any sub that closes over them reveals them.
sub closure {
  my $ref = shift;
  my %seen;
  my $cv = B::svref_2object($ref);
  my ($names, $values) = $cv->PADLIST->ARRAY;
  my @n = $names->ARRAY;
  my @v = $values->ARRAY;
  for my $i (0 .. $#n) {
    my $n = $n[$i];
    next unless ref $n and $n->can('PV') and defined $n->PV and $n->FLAGS & B::SVf_FAKE() and defined $v[$i];
    my $name = $n->PV;
    next if $name =~ /^&/;
    $seen{$name} = $v[$i]->can('object_2svref') ? $v[$i]->object_2svref : next;
  }
  return \%seen;
}
{
  my $c = closure(\&Image::ExifTool::ExtractInfo);
  $globals{"$_"} //= value($$c{$_}) for grep { /^[%\@]/ } keys %$c;
  my $t = closure(\&Image::ExifTool::SetFileType);
  $globals{"$_"} //= value($$t{$_}) for grep { /^[%\@]/ } keys %$t;
  my $x = closure(\&Image::ExifTool::XMP::FoundXMP);
  $globals{"XMP:$_"} //= value($$x{$_}) for grep { /^[%\@]/ } keys %$x;
  my $ns = closure(\&Image::ExifTool::XMP::RegisterNamespace);
  $globals{'%Image::ExifTool::XMP::uri2ns'} = value($$ns{'%uri2ns'});
}
$globals{'%Image::ExifTool::XMP::nsURI'} = value(\%nsURI);
# JIS X 0208 as one text: two bytes for each of its 94 x 94 places, or zeros where there is no character.
require Image::ExifTool::Charset::JIS;
$globals{'@JIS'} = value([join '', map { my $row = $_; map { pack 'n', $Image::ExifTool::Charset::JIS{$row << 8 | $_} // 0 } 0x21 .. 0x7e } 0x21 .. 0x74]);
global($_) for @GLOBALS;

my %codeOut;
while (my $item = shift @codeQueue) {
  my ($id, $ref, $name) = @$item;
  my $cv = B::svref_2object($ref);
  if ($cv->ROOT->isa('B::NULL')) { $codeOut{$id} = '{"name":' . json_str($name) . ',"native":true}'; next }
  my $big = $name =~ /::(Process|Write|Parse(?!Alt)|Get16|Get32|Decode$|Encode$|FoundTag|HandleTag|Options|Warn|Error|ReadValue|GetTagTable|Load|new|AUTOLOAD|SetByteOrder|GetValue|ExtractBinary)/;
  if ($big and $name !~ /::(ProcessNothing)$/) { $codeOut{$id} = '{"name":' . json_str($name) . ',"native":true}'; next }
  my $text = $deparse->coderef2text($ref);
  my ($pkg) = $text =~ /package ([\w:]+);/;
  $pkg ||= 'Image::ExifTool';
  my $outer = closure($ref);
  my @o = map { json_str($_) . ':' . ($_ =~ /^\$/ ? value(${ $$outer{$_} }) : value($$outer{$_})) } sort keys %$outer;
  # Named functions and package variables that this code refers to.
  my %calls;
  while ($text =~ /(?<![\$\@%\w'])&?([A-Za-z_][\w:]*)\(|\\&([\w:]+)|->([A-Za-z_]\w*)\(/g) {
    my $f = $1 || $2 || $3;
    my $full = $f =~ /::/ ? $f : defined &{"${pkg}::$f"} ? "${pkg}::$f" : "Image::ExifTool::$f";
    no strict 'refs';
    $calls{$f} = code(\&$full) if defined &$full and $full =~ /^Image::ExifTool/;
  }
  no strict 'refs';
  my %vars;
  while ($text =~ /([\$\@%])(?:\{?)([A-Za-z_][\w:]*)/g) {
    my ($sigil, $v) = ($1, $2);
    my $full = $v =~ /::/ ? $v : "${pkg}::$v";
    next if $full =~ /::(a|b|_|self|val)$/;
    for my $s ('%', '@', '$') {
      my $ok = $s eq '%' ? %$full : $s eq '@' ? @$full : defined $$full;
      next unless $ok;
      global("$s$full");
      $vars{"$s$v"} = "$s$full";
    }
  }
  $codeOut{$id} = '{"name":' . json_str($name) . ',"pkg":' . json_str($pkg) . ',"text":' . json_str($text) . ',"outer":{' . join(',', @o)
    . '},"calls":{' . join(',', map { json_str($_) . ":$calls{$_}" } sort keys %calls)
    . '},"vars":{' . join(',', map { json_str($_) . ':' . json_str($vars{$_}) } sort keys %vars) . '}}';
}

print '{"version":', json_str($Image::ExifTool::VERSION), ",\n\"tables\":{\n";
print join(",\n", map { json_str($_) . ":" . $tables{$_} } grep { defined $tables{$_} } sort keys %tables);
print "},\n\"structs\":{", join(",\n", map { qq("$_":$structs{$_}) } sort { $a <=> $b } keys %structs);
print "},\n\"shared\":{", join(",\n", map { qq("$_":) . ($shared{$_} // 'null') } sort { $a <=> $b } keys %shared);
print "},\n\"code\":{", join(",\n", map { qq("$_":$codeOut{$_}) } sort { $a <=> $b } keys %codeOut);
print "},\n\"globals\":{", join(",\n", map { json_str($_) . ':' . ($globals{$_} // 'null') } sort keys %globals);
print "}}\n";
printf STDERR "%d tables, %d code blocks; skipped tables: %s\n", scalar(keys %tables), scalar(keys %codeOut), join(' ', map { s/Image::ExifTool:://r } sort keys %skipped);
